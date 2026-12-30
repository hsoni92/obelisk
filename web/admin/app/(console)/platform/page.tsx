"use client";

import { PageHeader } from "@/components/layout/page-header";
import { MachineIdentityCard } from "@/components/platform/machine-identity-card";
import { PlatformSettings } from "@/components/platform/platform-settings";

export default function PlatformPage() {
  return (
    <>
      <PageHeader section="platform" />
      <MachineIdentityCard />
      <PlatformSettings />
    </>
  );
}