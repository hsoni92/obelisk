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

// ensureInstanceDataPVC waits for the StatefulSet and ensures its data PVC exists.
// With replicas=0, Kubernetes does not create claim templates until a pod schedules — we pre-create
// the PVC so offline volume restore can use a helper pod before the workload starts.
// We do not require Bound here; storage classes with volumeBindingMode WaitForFirstConsumer
// stay Pending until that helper (or the workload pod) mounts the volume.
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
		// Bound is ideal. Pending is OK for WaitForFirstConsumer storage (e.g. k3s local-path):
		// the claim binds once the offline restore helper pod mounts it.
		if phase == "Bound" || phase == "Pending" {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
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