package deployments

import "testing"

func TestParseVaultSecretRef(t *testing.T) {
	got, err := ParseVaultSecretRef("my-app/production/DATABASE_URL")
	if err != nil {
		t.Fatal(err)
	}
	if got.Project != "my-app" || got.Env != "production" || got.Name != "DATABASE_URL" {
		t.Fatalf("got %+v", got)
	}
	got2, err := ParseVaultSecretRef("secret:my-app/staging/API_KEY")
	if err != nil {
		t.Fatal(err)
	}
	if got2.Name != "API_KEY" {
		t.Fatalf("legacy prefix: %+v", got2)
	}
	if _, err := ParseVaultSecretRef("just-a-name"); err == nil {
		t.Fatal("expected error for bare name")
	}
}

func TestFormatVaultSecretRef(t *testing.T) {
	if FormatVaultSecretRef("p", "e", "n") != "p/e/n" {
		t.Fatal("format mismatch")
	}
}