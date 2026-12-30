package obelisk

import "testing"

func TestEnsureMachineIdentityAssignsBucketName(t *testing.T) {
	spec := DefaultSpec("local")
	if !EnsureMachineIdentity(&spec) {
		t.Fatal("expected new machine id")
	}
	if err := ValidateMachineID(spec.Machine.ID); err != nil {
		t.Fatal(err)
	}
	if spec.BackupBucketName() != spec.Machine.ID {
		t.Fatalf("bucket name = machine id, got %q", spec.BackupBucketName())
	}
	if spec.BackupRemoteReady() {
		t.Fatal("endpoint still required")
	}
	spec.Backup.Remote.Endpoint = "https://example.com"
	if !spec.BackupRemoteReady() {
		t.Fatal("expected ready with endpoint and id")
	}
}

func TestMachineDisplayNameAndValidation(t *testing.T) {
	spec := DefaultSpec("local")
	spec.Machine.ID = "abc12345"
	if got := MachineDisplayName(spec); got != "abc12345" {
		t.Fatalf("expected fallback to machine.id, got %q", got)
	}
	spec.Machine.Name = "  prod-eu-1  "
	if got := MachineDisplayName(spec); got != "prod-eu-1" {
		t.Fatalf("expected trimmed machine.name, got %q", got)
	}
	if err := ValidateMachineName(spec.Machine.Name); err != nil {
		t.Fatalf("expected valid name, got %v", err)
	}
	if err := ValidateMachineName(""); err != nil {
		t.Fatalf("empty name should be valid, got %v", err)
	}
	if err := ValidateMachineName("bad\nname"); err == nil {
		t.Fatal("expected error for control character in machine.name")
	}
	tooLong := ""
	for i := 0; i < 65; i++ {
		tooLong += "a"
	}
	if err := ValidateMachineName(tooLong); err == nil {
		t.Fatal("expected error for name > 64 chars")
	}
}
