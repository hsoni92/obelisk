package backup

import (
	"context"
	"fmt"
)

const mempalaceDataDir = "/data"

func mempalaceDumpK8s(ctx context.Context, ns, pod string) ([]byte, error) {
	inner := fmt.Sprintf(`tar --exclude='./.cache' -cf - -C %s .`, mempalaceDataDir)
	out, err := kubectlStdout(ctx, "exec", "-n", ns, pod, "-c", "mempalace", "--", "sh", "-ec", inner)
	if err != nil {
		return nil, fmt.Errorf("mempalace volume tar: %w", err)
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("mempalace volume tar produced empty output")
	}
	return out, nil
}