"use client";

import { PageHeader } from "@/components/layout/page-header";
import { VaultPanel } from "@/components/vault/vault-panel";

export default function VaultPage() {
  return (
    <>
      <PageHeader section="vault" />
      <VaultPanel />
    </>
  );
}