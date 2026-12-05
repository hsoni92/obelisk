package backup

import (
	"bytes"
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func restoreSilverbulletK8s(ctx context.Context, inst obelisk.ServiceInstance, dump []byte, keepScaledDown bool) error {
	ns := obeliskNamespace()
	release := inst.ReleaseName()
	pvc := "data-" + release + "-0"
	helper := silverbulletRestoreHelperName(inst)

	if _, err := kubectlOutput(ctx, "scale", "statefulset", "-n", ns, release, "--replicas=0"); err != nil {
		return fmt.Errorf("scale down silverbullet for restore: %w", err)
	}
	waitCtx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	_, _ = kubectlOutput(waitCtx, "wait", "--for=delete", "pod/"+release+"-0",
		"-n", ns, "--timeout=180s")

	if !keepScaledDown {
		defer func() {
			_, _ = kubectlOutput(ctx, "scale", "statefulset", "-n", ns, release, "--replicas=1")
		}()
	}

	manifest := fmt.Sprintf(`{
  "apiVersion": "v1",
  "kind": "Pod",
  "metadata": {
    "name": %q,
    "namespace": %q,
    "labels": {"app.kubernetes.io/component": "silverbullet-restore"}
  },
  "spec": {
    "restartPolicy": "Never",
    "volumes": [{"name": "data", "persistentVolumeClaim": {"claimName": %q}}],
    "containers": [{
      "name": "restore",
      "image": "alpine:3.20",
      "command": ["sleep", "3600"],
      "volumeMounts": [{"name": "data", "mountPath": "/data"}],
      "securityContext": {"runAsUser": 0}
    }]
  }
}`, helper, ns, pvc)

	if err := kubectlStdin(ctx, strings.NewReader(manifest), "apply", "-f", "-"); err != nil {
		return fmt.Errorf("silverbullet restore helper pod: %w", err)
	}
	defer func() {
		_, _ = kubectlOutput(ctx, "delete", "pod", "-n", ns, helper, "--ignore-not-found", "--wait=true")
	}()

	readyCtx, readyCancel := context.WithTimeout(ctx, 5*time.Minute)
	defer readyCancel()
	if _, err := kubectlOutput(readyCtx, "wait", "--for=condition=Ready", "pod/"+helper,
		"-n", ns, "--timeout=300s"); err != nil {
		return fmt.Errorf("silverbullet restore helper not ready: %w", err)
	}

	tarScript := fmt.Sprintf(`tar -xf - -C %s`, silverbulletDataDir)
	if err := kubectlStdin(ctx, bytes.NewReader(dump), "exec", "-i", "-n", ns, helper, "-c", "restore",
		"--", "sh", "-ec", tarScript); err != nil {
		return fmt.Errorf("extract silverbullet backup: %w", err)
	}
	fixPerms := `chown -R 1000:1000 /data
touch /data/.obelisk-silverbullet-bootstrapped 2>/dev/null || true
chown 1000:1000 /data/.obelisk-silverbullet-bootstrapped 2>/dev/null || true`
	if _, err := kubectlOutput(ctx, "exec", "-n", ns, helper, "-c", "restore", "--",
		"sh", "-ec", fixPerms); err != nil {
		return fmt.Errorf("silverbullet data permissions: %w", err)
	}
	return nil
}

func silverbulletRestoreHelperName(inst obelisk.ServiceInstance) string {
	s := strings.ReplaceAll(inst.StateKey(), "/", "-")
	if len(s) > 48 {
		s = s[len(s)-48:]
	}
	return "obelisk-silverbullet-restore-" + s
}