package backup

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/hsoni92/obelisk/internal/backup/lineage"
	"github.com/hsoni92/obelisk/internal/config"
	"github.com/hsoni92/obelisk/internal/controller"
	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// Deploy-from-backup (new service) — not wired to POST /backups/clone; see CloneBackup.

// CloneOutcome reports deploy-from-backup results.
type CloneOutcome struct {
	Instance     obelisk.ServiceInstance
	RestoreOK    bool
	RestoreError string
}

// WaitInstanceRunning polls until the instance state is running or timeout.
func WaitInstanceRunning(
	ctx context.Context,
	rec controller.Reconciler,
	spec obelisk.Spec,
	serviceType, instanceID string,
	timeout time.Duration,
) error {
	if timeout <= 0 {
		timeout = 3 * time.Minute
	}
	deadline := time.Now().Add(timeout)
	key := serviceType + "/" + instanceID
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("timeout waiting for %s to be running", key)
		}
		states := rec.ObserveServiceStates(ctx, spec)
		if states[key] == "running" {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
}

// WaitInstanceProvisioned waits until the instance StatefulSet and data PVC exist.
func WaitInstanceProvisioned(
	ctx context.Context,
	serviceType, instanceID string,
	timeout time.Duration,
) error {
	if timeout <= 0 {
		timeout = 3 * time.Minute
	}
	inst := obelisk.ServiceInstance{Type: serviceType, ID: instanceID}
	release := inst.ReleaseName()
	pvc := "data-" + release + "-0"
	ns := obeliskNamespace()
	deadline := time.Now().Add(timeout)
	key := inst.StateKey()
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("timeout waiting for %s storage to be provisioned", key)
		}
		if _, err := kubectlOutput(ctx, "get", "statefulset", release, "-n", ns); err == nil {
			if _, err := kubectlOutput(ctx, "get", "pvc", pvc, "-n", ns); err == nil {
				return nil
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
}

// PrepareCloneInstance validates the backup and appends a new instance to spec (caller must Save).
func PrepareCloneInstance(
	configPath string,
	spec *obelisk.Spec,
	sourceType, sourceInstanceID, backupID, newID, displayName string,
) (obelisk.ServiceInstance, lineage.Node, error) {
	sourceType = strings.ToLower(strings.TrimSpace(sourceType))
	if !obelisk.ServiceTypeSupportsBackup(sourceType) {
		return obelisk.ServiceInstance{}, lineage.Node{}, fmt.Errorf("type %q does not support data backup", sourceType)
	}
	idx, err := lineage.Load(configPath)
	if err != nil {
		return obelisk.ServiceInstance{}, lineage.Node{}, err
	}
	backupID = strings.TrimSpace(backupID)
	if backupID == "" {
		_, forest, ok := lineage.ListNodes(idx, sourceType, sourceInstanceID)
		if !ok || strings.TrimSpace(forest.ActiveBackupID) == "" {
			return obelisk.ServiceInstance{}, lineage.Node{}, fmt.Errorf("no active backup on source instance")
		}
		backupID = forest.ActiveBackupID
	}
	node, _, ok := lineage.NodeByID(idx, sourceType, sourceInstanceID, backupID)
	if !ok {
		return obelisk.ServiceInstance{}, lineage.Node{}, fmt.Errorf("backup %q not found", backupID)
	}
	if newID == "" {
		newID = obelisk.AllocateInstanceIDForType(spec, sourceType)
	}
	inst, err := obelisk.NewServiceInstance(sourceType, newID, displayName)
	if err != nil {
		return obelisk.ServiceInstance{}, lineage.Node{}, err
	}
	if creds, ok := lineage.CredentialsForClone(idx, *spec, sourceType, sourceInstanceID); ok {
		inst.Credentials = creds
	}
	if _, _, taken := obelisk.FindInstanceByTypeAndID(spec, inst.Type, inst.ID); taken {
		return obelisk.ServiceInstance{}, lineage.Node{}, fmt.Errorf("instance id %q already exists", inst.ID)
	}
	if node.Witness.ReplicationFactor > 0 {
		rf := node.Witness.ReplicationFactor
		inst.Backup.PolicyOverride = &obelisk.InstanceBackupPolicyOverride{
			ReplicationFactor: &rf,
		}
	}
	spec.Instances = append(spec.Instances, inst)
	return inst, node, nil
}

// CompleteCloneRestore downloads the backup, waits for the new instance, and applies data.
func CompleteCloneRestore(
	ctx context.Context,
	configPath, helmRoot string,
	inst obelisk.ServiceInstance,
	node lineage.Node,
	sourceBackupID string,
) (CloneOutcome, error) {
	out := CloneOutcome{Instance: inst}
	rec := controller.Reconciler{ConfigPath: configPath, HelmRoot: helmRoot}
	controller.ReconcileAsync(rec)

	ctx, cancel := context.WithTimeout(ctx, 12*time.Minute)
	defer cancel()

	cfg := config.EnsureReadablePath(configPath)
	spec, err := config.Load(cfg)
	if err != nil {
		return out, err
	}

	dump, err := FetchObjectFromDestinations(ctx, cfg, spec, node.ObjectKey)
	if err != nil {
		return out, err
	}

	offline := obelisk.ServiceTypeUsesOfflineVolumeRestore(inst.Type)
	var restoreOpts RestoreOpts
	if offline {
		restoreOpts.KeepWorkloadScaledDown = true
		if err := WaitInstanceProvisioned(ctx, inst.Type, inst.ID, 3*time.Minute); err != nil {
			out.RestoreError = err.Error()
			_ = lineage.SetForestProvenance(configPath, inst.Type, inst.ID, sourceBackupID)
			return out, fmt.Errorf("instance created; restore pending: %w", err)
		}
	} else {
		if err := WaitInstanceRunning(ctx, rec, spec, inst.Type, inst.ID, 3*time.Minute); err != nil {
			out.RestoreError = err.Error()
			_ = lineage.SetForestProvenance(configPath, inst.Type, inst.ID, sourceBackupID)
			return out, fmt.Errorf("instance created; restore pending: %w", err)
		}
	}

	if err := RestoreInstanceData(ctx, inst, dump, restoreOpts); err != nil {
		out.RestoreError = err.Error()
		_ = lineage.SetForestProvenance(configPath, inst.Type, inst.ID, sourceBackupID)
		return out, fmt.Errorf("instance created; restore failed: %w", err)
	}

	if offline {
		enabled, enableErr := enableCloneInstance(cfg, inst)
		if enableErr != nil {
			out.RestoreError = enableErr.Error()
			_ = lineage.SetForestProvenance(configPath, inst.Type, inst.ID, sourceBackupID)
			return out, fmt.Errorf("restore ok; enable instance: %w", enableErr)
		}
		out.Instance = enabled
		if _, reconcileErr := rec.Reconcile(ctx); reconcileErr != nil {
			out.RestoreError = reconcileErr.Error()
			_ = lineage.SetForestProvenance(configPath, inst.Type, inst.ID, sourceBackupID)
			return out, fmt.Errorf("restore ok; start workload: %w", reconcileErr)
		}
	}

	out.RestoreOK = true
	if err := lineage.SetForestProvenance(configPath, inst.Type, inst.ID, sourceBackupID); err != nil {
		return out, err
	}
	return out, nil
}

func enableCloneInstance(configPath string, inst obelisk.ServiceInstance) (obelisk.ServiceInstance, error) {
	spec, err := config.Load(configPath)
	if err != nil {
		return inst, err
	}
	found, idx, ok := obelisk.FindInstanceByTypeAndID(&spec, inst.Type, inst.ID)
	if !ok {
		return inst, fmt.Errorf("instance %s not in config", inst.StateKey())
	}
	if !found.Enabled {
		found.Enabled = true
		spec.Instances[idx] = found
		if err := config.Save(configPath, spec); err != nil {
			return inst, err
		}
	}
	return found, nil
}