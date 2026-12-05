package backup

import (
	"context"
	"fmt"
)

const silverbulletDataDir = "/data"

func silverbulletDumpK8s(ctx context.Context, ns, pod string) ([]byte, error) {
	inner := fmt.Sprintf(`tar -cf - -C %s .`, silverbulletDataDir)
	out, err := kubectlStdout(ctx, "exec", "-n", ns, pod, "-c", "silverbullet", "--", "sh", "-ec", inner)
	if err != nil {
		return nil, fmt.Errorf("silverbullet volume tar: %w", err)
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("silverbullet volume tar produced empty output")
	}
	return out, nil
}