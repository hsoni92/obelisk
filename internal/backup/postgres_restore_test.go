package backup

import "testing"

func TestPostgresRestoreDB(t *testing.T) {
	clusterDump := []byte("--\n-- PostgreSQL database cluster dump\n--\n\n\\connect myapp\n")
	if got := postgresRestoreDB(clusterDump, "obelisk"); got != "postgres" {
		t.Fatalf("cluster dump: got %q, want %q", got, "postgres")
	}

	connectOnlyDump := []byte("CREATE DATABASE extra;\n\\connect extra\nCREATE TABLE t(id int);\n")
	if got := postgresRestoreDB(connectOnlyDump, "obelisk"); got != "postgres" {
		t.Fatalf("connect-only dump: got %q, want %q", got, "postgres")
	}

	singleDBDump := []byte("--\n-- PostgreSQL database dump\n--\nCREATE TABLE users(id int);\n")
	if got := postgresRestoreDB(singleDBDump, "obelisk"); got != "obelisk" {
		t.Fatalf("single-db dump: got %q, want %q", got, "obelisk")
	}
}

func TestMySQLRestoreDB(t *testing.T) {
	allDBDump := []byte("-- Current Database: `myapp`\nCREATE DATABASE IF NOT EXISTS `myapp`;\nUSE `myapp`;\n")
	if got := mysqlRestoreDB(allDBDump, "obelisk"); got != "" {
		t.Fatalf("all-db dump: got %q, want empty", got)
	}

	singleDBDump := []byte("-- MySQL dump\nCREATE TABLE users(id int);\n")
	if got := mysqlRestoreDB(singleDBDump, "obelisk"); got != "obelisk" {
		t.Fatalf("single-db dump: got %q, want %q", got, "obelisk")
	}
}
