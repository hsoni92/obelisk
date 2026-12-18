package backup

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"strings"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

func restoreInstanceK8s(ctx context.Context, spec obelisk.Spec, inst obelisk.ServiceInstance, dump []byte, opts RestoreOpts) error {
	release := inst.ReleaseName()
	pod := release + "-0"
	ns := obeliskNamespace()
	user, pass, db := obelisk.ResolvedDBCreds(inst)
	mongoEdgeTLS := MongoEdgeTLSEnabled(ctx, spec)
	switch inst.Type {
	case "postgres":
		targetDB := postgresRestoreDB(dump, db)
		inner := fmt.Sprintf(`PGPASSWORD=%q psql -U %q -d %q -v ON_ERROR_STOP=1 -f -`, pass, user, targetDB)
		if err := kubectlStdin(ctx, bytes.NewReader(dump), "exec", "-i", "-n", ns, pod, "-c", "postgres", "--", "sh", "-ec", inner); err != nil {
			if user != "postgres" && strings.Contains(err.Error(), "does not exist") {
				inner = fmt.Sprintf(`PGPASSWORD=%q psql -U postgres -d %q -v ON_ERROR_STOP=1 -f -`, pass, targetDB)
				return kubectlStdin(ctx, bytes.NewReader(dump), "exec", "-i", "-n", ns, pod, "-c", "postgres", "--", "sh", "-ec", inner)
			}
			return err
		}
		return nil
	case "mysql":
		inner := fmt.Sprintf(`mysql -u%q -p%q`, user, pass)
		if targetDB := mysqlRestoreDB(dump, db); targetDB != "" {
			inner = fmt.Sprintf(`mysql -u%q -p%q %q`, user, pass, targetDB)
		}
		return kubectlStdin(ctx, bytes.NewReader(dump), "exec", "-i", "-n", ns, pod, "-c", "mysql", "--", "sh", "-ec", inner)
	case "mongodb":
		inner := fmt.Sprintf(
			`mongorestore --archive --drop --username=%q --password=%q --authenticationDatabase=admin%s`,
			user, pass, mongoRestoreK8sTLSFlags(mongoEdgeTLS),
		)
		return kubectlStdin(ctx, bytes.NewReader(dump), "exec", "-i", "-n", ns, pod, "-c", "mongodb", "--", "sh", "-ec", inner)
	case "rustfs":
		inner := fmt.Sprintf(`tar -xf - -C %s`, rustfsDataDir)
		return kubectlStdin(ctx, bytes.NewReader(dump), "exec", "-i", "-n", ns, pod, "-c", "rustfs", "--", "sh", "-ec", inner)
	case "qdrant":
		key := qdrantAPIKey(inst)
		if key == "" {
			return fmt.Errorf("qdrant api key missing in instance credentials")
		}
		return qdrantRestoreFullSnapshotK8s(ctx, ns, pod, key, dump)
	case "forgejo":
		_ = pod
		return restoreForgejoK8s(ctx, inst, dump, opts.KeepWorkloadScaledDown)
	case "silverbullet":
		_ = pod
		return restoreSilverbulletK8s(ctx, inst, dump, opts.KeepWorkloadScaledDown)
	case "mempalace":
		_ = pod
		return restoreMempalaceK8s(ctx, inst, dump, opts.KeepWorkloadScaledDown)
	default:
		return fmt.Errorf("unsupported type %q", inst.Type)
	}
}

func kubectlStdin(ctx context.Context, stdin io.Reader, args ...string) error {
	_, err := kubectlCombined(ctx, stdin, args...)
	return err
}
