package backup

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// dataPVCName is the StatefulSet volume claim for ordinal 0 (template name "data").
func dataPVCName(release string) string {
	return "data-" + release + "-0"
}

type stsVolumeClaims struct {
	Spec struct {
		VolumeClaimTemplates []struct {
			Metadata struct {
				Name string `json:"name"`
			} `json:"metadata"`
			Spec json.RawMessage `json:"spec"`
		} `json:"volumeClaimTemplates"`
	} `json:"spec"`
}

// ensureInstanceDataPVC waits for the StatefulSet and ensures its data PVC exists and is bound.
// With replicas=0, Kubernetes does not create claim templates until a pod schedules — we pre-create
// the PVC so offline volume restore can use a helper pod before the workload starts.
// WaitForFirstConsumer storage (k3s local-path) is bound via a short-lived consumer pod when needed.
func ensureInstanceDataPVC(ctx context.Context, inst obelisk.ServiceInstance, timeout time.Duration) error {
	if timeout <= 0 {
		timeout = 5 * time.Minute
	}
	release := inst.ReleaseName()
	ns := obeliskNamespace()
	pvc := dataPVCName(release)
	deadline := time.Now().Add(timeout)

	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("timeout waiting for %s storage to be provisioned", inst.StateKey())
		}
		if _, err := kubectlOutput(ctx, "get", "statefulset", release, "-n", ns); err != nil {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(2 * time.Second):
			}
			continue
		}
		exists, err := pvcExists(ctx, pvc, ns)
		if err != nil {
			return err
		}
		if !exists {
			if err := createDataPVCFromStatefulSet(ctx, release, ns, pvc); err != nil {
				return err
			}
		}
		phase, err := pvcPhase(ctx, pvc, ns)
		if err != nil {
			return err
		}
		if phase == "Bound" {
			return nil
		}
		// k3s local-path (WaitForFirstConsumer) stays Pending until a pod mounts the claim.
		return bindDataPVCWithConsumerPod(ctx, inst, pvc, ns, deadline)
	}
}

func offlineVolumeBindPodName(inst obelisk.ServiceInstance) string {
	s := strings.ReplaceAll(inst.StateKey(), "/", "-")
	if len(s) > 40 {
		s = s[len(s)-40:]
	}
	return "obelisk-offline-bind-" + s
}

// bindDataPVCWithConsumerPod schedules a short-lived pod so WaitForFirstConsumer PVCs bind.
func bindDataPVCWithConsumerPod(ctx context.Context, inst obelisk.ServiceInstance, pvc, ns string, deadline time.Time) error {
	pod := offlineVolumeBindPodName(inst)
	_, _ = kubectlOutput(ctx, "delete", "pod", pod, "-n", ns, "--ignore-not-found", "--wait=true")

	manifest := fmt.Sprintf(`{
  "apiVersion": "v1",
  "kind": "Pod",
  "metadata": {
    "name": %q,
    "namespace": %q,
    "labels": {"app.kubernetes.io/component": "offline-volume-bind"}
  },
  "spec": {
    "restartPolicy": "Never",
    "volumes": [{"name": "data", "persistentVolumeClaim": {"claimName": %q}}],
    "containers": [{
      "name": "bind",
      "image": "alpine:3.20",
      "command": ["sleep", "300"],
      "volumeMounts": [{"name": "data", "mountPath": "/data"}],
      "securityContext": {"runAsUser": 0}
    }]
  }
}`, pod, ns, pvc)

	if err := kubectlStdin(ctx, strings.NewReader(manifest), "apply", "-f", "-"); err != nil {
		return fmt.Errorf("offline volume bind pod: %w", err)
	}
	defer func() {
		_, _ = kubectlOutput(ctx, "delete", "pod", pod, "-n", ns, "--ignore-not-found", "--wait=true")
	}()

	waitSec := int(time.Until(deadline).Seconds())
	if waitSec < 30 {
		waitSec = 30
	}
	if waitSec > 300 {
		waitSec = 300
	}
	waitArgs := fmt.Sprintf("%ds", waitSec)
	bindCtx, cancel := context.WithDeadline(ctx, deadline)
	defer cancel()
	if _, err := kubectlOutput(bindCtx, "wait", "--for=condition=Ready", "pod/"+pod,
		"-n", ns, "--timeout="+waitArgs); err != nil {
		return fmt.Errorf("offline volume bind pod not ready (pvc %s): %w", pvc, err)
	}
	phase, err := pvcPhase(ctx, pvc, ns)
	if err != nil {
		return err
	}
	if phase != "Bound" {
		return fmt.Errorf("pvc %s still %q after bind pod", pvc, phase)
	}
	return nil
}

func pvcExists(ctx context.Context, name, ns string) (bool, error) {
	_, err := kubectlOutput(ctx, "get", "pvc", name, "-n", ns)
	if err == nil {
		return true, nil
	}
	if strings.Contains(err.Error(), "NotFound") || strings.Contains(err.Error(), "not found") {
		return false, nil
	}
	return false, err
}

func pvcPhase(ctx context.Context, name, ns string) (string, error) {
	out, err := kubectlOutput(ctx, "get", "pvc", name, "-n", ns, "-o", "jsonpath={.status.phase}")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

func createDataPVCFromStatefulSet(ctx context.Context, release, ns, pvcName string) error {
	raw, err := kubectlOutput(ctx, "get", "statefulset", release, "-n", ns, "-o", "json")
	if err != nil {
		return fmt.Errorf("read statefulset %s: %w", release, err)
	}
	var doc stsVolumeClaims
	if err := json.Unmarshal(raw, &doc); err != nil {
		return fmt.Errorf("parse statefulset %s: %w", release, err)
	}
	if len(doc.Spec.VolumeClaimTemplates) == 0 {
		return fmt.Errorf("statefulset %s has no volumeClaimTemplates", release)
	}
	tpl := doc.Spec.VolumeClaimTemplates[0]
	var spec any
	if err := json.Unmarshal(tpl.Spec, &spec); err != nil {
		return fmt.Errorf("parse volume claim template for %s: %w", release, err)
	}
	manifest := map[string]any{
		"apiVersion": "v1",
		"kind":       "PersistentVolumeClaim",
		"metadata": map[string]any{
			"name":      pvcName,
			"namespace": ns,
		},
		"spec": spec,
	}
	body, err := json.Marshal(manifest)
	if err != nil {
		return err
	}
	if err := kubectlStdin(ctx, strings.NewReader(string(body)), "apply", "-f", "-"); err != nil {
		return fmt.Errorf("create data pvc %s: %w", pvcName, err)
	}
	return nil
}