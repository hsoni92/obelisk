package backup

import (
	"context"
	"fmt"
)

const forgejoDataDir = "/data"

func forgejoDumpK8s(ctx context.Context, ns, pod string) ([]byte, error) {
	inner := fmt.Sprintf(`tar -cf - -C %s .`, forgejoDataDir)
	out, err := kubectlStdout(ctx, "exec", "-n", ns, pod, "-c", "forgejo", "--", "sh", "-ec", inner)
	if err != nil {
		return nil, fmt.Errorf("forgejo volume tar: %w", err)
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("forgejo volume tar produced empty output")
	}
	return out, nil
}