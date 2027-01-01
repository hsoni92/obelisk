package deployments

import "testing"

func TestNormalizeDeploymentKind(t *testing.T) {
	if got := NormalizeDeploymentKind(""); got != DefaultDeploymentKind {
		t.Fatalf("empty: got %q", got)
	}
	if got := NormalizeDeploymentKind(" Speech "); got != "speech" {
		t.Fatalf("trim: got %q", got)
	}
}

func TestValidateDeploymentKind(t *testing.T) {
	if err := ValidateDeploymentKind("speech"); err != nil {
		t.Fatal(err)
	}
	if err := ValidateDeploymentKind("default"); err != nil {
		t.Fatal(err)
	}
	if err := ValidateDeploymentKind("9bad"); err == nil {
		t.Fatal("expected error for leading digit")
	}
	if err := ValidateDeploymentKind(""); err != nil {
		t.Fatal("empty normalizes to default")
	}
}