"use client";

import { CodeBlock } from "@/components/ui/code-block";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CardHeading } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusDot } from "@/components/ui/status-dot";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  EditAccountDialog,
  type AccountEdit,
} from "@/components/exposure/edit-account-dialog";
import {
  GatewayAccessKeys,
  type KeyModelScope,
} from "@/components/exposure/gateway-access-keys";
import {
  ProviderValidationPanel,
  type ValidationState,
} from "@/components/exposure/provider-validation";
import type { GatewayAccessKeyView, ProviderValidation } from "@/lib/types";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  FlaskConical,
  Info,
  Link2,
  Pencil,
  Plus,
  Trash2,
  Users,
  type LucideIcon,
} from "lucide-react";
import * as React from "react";

export type GatewayAccount = {
  id: string;
  label: string;
  subtitle?: string;
  /** Detected vendor shown as a pill next to the label. */
  provider?: string;
  enabled: boolean;
  /** Set when the account can't be used yet (e.g. "no key"). */
  warning?: string;
  /** Extra consequence shown when removing the account. */
  removeNote?: string;
  /**
   * Compact row: shown as "namespace/label" on one line, with `details` behind an info icon
   * instead of a subtitle and vendor pill.
   */
  namespace?: string;
  details?: {
    label: string;
    value: string;
    progress?: { value: number; max: number; tone?: "default" | "warning" | "danger" };
  }[];
};

export type AddField = {
  name: string;
  label: string;
  type?: string;
  placeholder?: string;
  /** Renders a select instead of a text input; the first option is the default. */
  options?: { value: string; label: string }[];
  /** Hide the field (and skip its required check) for the current form values. */
  visible?: (values: Record<string, string>) => boolean;
  /** Placeholder per current form values (e.g. depends on a select). */
  placeholderFor?: (values: Record<string, string>) => string | undefined;
  optional?: boolean;
};

export type GatewayCardProps = {
  icon: LucideIcon;
  title: string;
  description: string;
  baseURL: string;
  enabled: boolean;
  tokenConfigured: boolean;
  accessKeys: GatewayAccessKeyView[];
  accounts: GatewayAccount[];
  /** Noun for accounts, e.g. "account" / "mailbox". */
  noun: string;
  addFields: AddField[];
  /** Why an account's `label` value is not acceptable; `accountId` is set when renaming. */
  labelError?: (label: string, accountId?: string) => string | undefined;
  tokenReveal?: string | null;
  onDismissToken?: () => void;
  /** Optional right-hand pane rendered inside the same card (e.g. metrics). */
  aside?: React.ReactNode;
  /** Optional block rendered below the accounts list. */
  extra?: React.ReactNode;
  /** Link shown beside the Endpoint title. */
  endpointDocs?: React.ReactNode;
  testLabel: string;
  testDisabledReason?: string;
  onToggle: (enabled: boolean) => Promise<void>;
  onCreateAccessKey: (
    name: string,
    expiresIn: string,
    allowedModels?: string[],
    allowedCapabilities?: string[],
  ) => Promise<void>;
  /** OpenRouter only: per-key model allowlists. */
  keyModels?: KeyModelScope;
  onToggleAccessKey: (id: string, enabled: boolean) => Promise<void>;
  onDeleteAccessKey: (id: string) => Promise<void>;
  onTest: () => Promise<void>;
  onAdd: (values: Record<string, string>) => Promise<void>;
  /** Optional live pre-check of the entered values (debounced); gates the Add button. */
  validateAccount?: (values: Record<string, string>) => Promise<ProviderValidation>;
  onToggleAccount: (id: string, enabled: boolean) => Promise<void>;
  /** Enables renaming and key replacement. Reject to keep the dialog open. */
  onEditAccount?: (id: string, edit: AccountEdit) => Promise<void>;
  onRemoveAccount: (id: string) => Promise<void>;
};

export function GatewayCard(p: GatewayCardProps) {
  const [pending, setPending] = React.useState<string | null>(null);
  const [addOpen, setAddOpen] = React.useState(false);
  const [editTarget, setEditTarget] = React.useState<GatewayAccount | null>(null);
  const [removeTarget, setRemoveTarget] = React.useState<GatewayAccount | null>(
    null,
  );

  const usable = p.accounts.filter((a) => a.enabled && !a.warning).length;
  const steps = [
    { id: "enable", label: "Enable", done: p.enabled },
    { id: "token", label: "Access key", done: p.tokenConfigured },
    { id: "account", label: `Add ${p.noun}`, done: usable > 0 },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const ready = doneCount === steps.length;
  const nextStep = steps.find((s) => !s.done)?.id;

  async function run(key: string, fn: () => Promise<void>) {
    setPending(key);
    try {
      await fn();
    } finally {
      setPending(null);
    }
  }

  const status = !p.enabled
    ? { label: "Off", dot: <StatusDot tone="idle" className="size-1.5" /> }
    : ready
      ? {
          label: "Live",
          dot: (
            <span
              aria-hidden
              className="inline-block size-2 shrink-0 rounded-full bg-broadcast shadow-[0_0_0_3px_color-mix(in_srgb,var(--broadcast)_24%,transparent)]"
            />
          ),
        }
      : {
          label: `Setup ${doneCount}/3`,
          dot: <StatusDot tone="warn" pulse className="size-1.5" />,
        };

  const nounCap = `${p.noun[0].toUpperCase()}${p.noun.slice(1)}s`;

  return (
    <section
      aria-label={p.title}
      className="flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm"
    >
      <CardHeading
        icon={p.icon}
        tone="neutral"
        title={p.title}
        description={p.description}
        badge={
          <span
            role="status"
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground"
          >
            {status.dot}
            <span>{status.label}</span>
          </span>
        }
        actions={
          <Switch
            aria-label={`Enable ${p.title}`}
            checked={p.enabled}
            disabled={pending === "toggle"}
            onCheckedChange={(v) => void run("toggle", () => p.onToggle(v))}
          />
        }
        className="flex-nowrap"
      />
      <div
        className={cn(
          "flex-1",
          p.aside && "grid xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]",
        )}
      >
        <div className="flex min-w-0 flex-col p-4">
          {/* Setup progress — disappears once live */}
          {p.enabled && !ready && (
            <div className="mt-3" role="group" aria-label="Setup progress">
              <div className="flex gap-1">
                {steps.map((s) => (
                  <span
                    key={s.id}
                    className={cn(
                      "h-1 flex-1 rounded-full",
                      s.done
                        ? "bg-success"
                        : s.id === nextStep
                          ? "bg-broadcast"
                          : "bg-border",
                    )}
                  />
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                Next:{" "}
                <span className="font-medium text-foreground">
                  {steps.find((s) => !s.done)?.label}
                </span>
              </p>
            </div>
          )}

          <div className="mb-4 mt-4 space-y-4">
            <Block icon={Link2} title="Endpoint" addon={p.endpointDocs}>
              <CodeBlock
                inline
                language="url"
                code={p.baseURL}
                copyLabel="Copy base URL"
              />
            </Block>

            <GatewayAccessKeys
              keys={p.accessKeys}
              configured={p.tokenConfigured}
              highlight={nextStep === "token"}
              pending={pending}
              tokenReveal={p.tokenReveal}
              onDismissToken={p.onDismissToken}
              onCreate={(name, expiresIn, allowedModels, allowedCapabilities) =>
                run("access-key", () =>
                  p.onCreateAccessKey(name, expiresIn, allowedModels, allowedCapabilities),
                )
              }
              models={p.keyModels}
              onToggle={(id, enabled) =>
                run(`key-${id}`, () => p.onToggleAccessKey(id, enabled))
              }
              onDelete={(id) => run(`key-${id}`, () => p.onDeleteAccessKey(id))}
            />

            <Block
              icon={Users}
              title={nounCap}
              meta={`${usable} of ${p.accounts.length} active`}
              action={
                p.accounts.length > 0 ? (
                  <Button
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    variant={nextStep === "account" ? "default" : "outline"}
                    onClick={() => setAddOpen(true)}
                  >
                    <Plus className="size-3" /> Add
                  </Button>
                ) : undefined
              }
            >
              {p.accounts.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setAddOpen(true)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg border border-dashed px-3 py-2.5 text-left transition-colors hover:bg-muted",
                    nextStep === "account"
                      ? "border-broadcast/50"
                      : "border-border",
                  )}
                >
                  <Plus className="size-4 text-muted-foreground" />
                  <span>
                    <span className="block text-[13px] font-medium">
                      Add your first {p.noun}
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      Requests are balanced across enabled {p.noun}s
                    </span>
                  </span>
                </button>
              ) : (
                <TooltipProvider delayDuration={100}>
                <ul className="max-h-44 divide-y divide-border/60 overflow-y-auto rounded-lg bg-muted/30 ring-1 ring-border/60">
                  {p.accounts.map((a) => (
                    <li
                      key={a.id}
                      className="flex items-center gap-2.5 px-2.5 py-1.5"
                    >
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-background text-[10px] font-bold uppercase text-muted-foreground ring-1 ring-border/60">
                        {a.label.slice(0, a.namespace ? 1 : 2)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 text-[13px] font-medium leading-4">
                          <span className="truncate" title={a.label}>
                            {a.namespace && (
                              <span className="font-semibold text-link">{a.namespace}/</span>
                            )}
                            {a.label}
                          </span>
                          {!a.namespace && a.provider && (
                            <span className="shrink-0 rounded-full bg-foreground/[0.07] px-1.5 py-px text-[10px] font-semibold text-muted-foreground ring-1 ring-border">
                              {a.provider}
                            </span>
                          )}
                        </p>
                        {a.subtitle && (
                          <p className="truncate font-mono text-[10px] text-muted-foreground">
                            {a.subtitle}
                          </p>
                        )}
                      </div>
                      {a.warning && (
                        <Badge variant="warning">{a.warning}</Badge>
                      )}
                      {a.details && a.details.length > 0 && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              aria-label={`Details for ${a.label}`}
                              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <Info className="size-3.5" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent side="top" className="max-w-xs px-3 py-2">
                            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[11px]">
                              {a.details.map((d) => (
                                <React.Fragment key={d.label}>
                                  <dt className="text-muted-foreground">{d.label}</dt>
                                  <dd className="break-all font-mono">
                                    {d.value}
                                    {d.progress && d.progress.max > 0 && (
                                      <div
                                        className="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted"
                                        role="progressbar"
                                        aria-valuenow={Math.round(d.progress.value)}
                                        aria-valuemin={0}
                                        aria-valuemax={d.progress.max}
                                      >
                                        <div
                                          className={cn(
                                            "h-full rounded-full transition-all",
                                            d.progress.tone === "danger"
                                              ? "bg-destructive"
                                              : d.progress.tone === "warning"
                                                ? "bg-amber-500"
                                                : "bg-primary/70",
                                          )}
                                          style={{
                                            width: `${Math.min(100, Math.max(0, (d.progress.value / d.progress.max) * 100))}%`,
                                          }}
                                        />
                                      </div>
                                    )}
                                  </dd>
                                </React.Fragment>
                              ))}
                            </dl>
                          </TooltipContent>
                        </Tooltip>
                      )}
                      <Switch
                        aria-label={`${a.enabled ? "Disable" : "Enable"} ${a.label}`}
                        checked={a.enabled}
                        onCheckedChange={(v) =>
                          void run(`acc-${a.id}`, () =>
                            p.onToggleAccount(a.id, v),
                          )
                        }
                      />
                      {p.onEditAccount && (
                        <button
                          type="button"
                          aria-label={`Edit ${a.label}`}
                          title="Edit"
                          onClick={() => setEditTarget(a)}
                          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <Pencil className="size-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${a.label}`}
                        title="Remove"
                        onClick={() => setRemoveTarget(a)}
                        className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
                </TooltipProvider>
              )}
            </Block>

            {p.extra}
          </div>

          <footer className="mt-auto flex items-center gap-3 border-t border-border/60 pt-3">
            <FlaskConical
              className="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <p className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
              {ready ? "Ready for traffic." : p.testDisabledReason}
            </p>
            <Button
              size="sm"
              variant={ready ? "default" : "outline"}
              disabled={!ready || pending === "test"}
              onClick={() => void run("test", p.onTest)}
            >
              {pending === "test" ? "Testing…" : p.testLabel}
            </Button>
          </footer>
        </div>
        {p.aside && (
          <div className="min-w-0 border-t border-border/60 xl:border-l xl:border-t-0">
            {p.aside}
          </div>
        )}
      </div>

      <AddAccountDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        noun={p.noun}
        title={p.title}
        fields={p.addFields}
        labelError={p.labelError}
        onAdd={p.onAdd}
        validate={p.validateAccount}
      />

      {p.onEditAccount && editTarget && (
        <EditAccountDialog
          account={editTarget}
          noun={p.noun}
          labelError={p.labelError}
          takenLabels={p.accounts
            .filter((a) => a.id !== editTarget.id)
            .map((a) => a.label.toLowerCase())}
          onSave={p.onEditAccount}
          onClose={() => setEditTarget(null)}
        />
      )}

      <AlertDialog
        open={!!removeTarget}
        onOpenChange={(o) => !o && setRemoveTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removeTarget?.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              This {p.noun} and its stored secret are deleted. This can’t be
              undone. {removeTarget?.removeNote}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                removeTarget &&
                void run(`acc-${removeTarget.id}`, () =>
                  p.onRemoveAccount(removeTarget.id),
                )
              }
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** Compact labelled block: eyebrow title (+ meta / action) over content. */
function Block({
  icon: Icon,
  title,
  addon,
  meta,
  action,
  children,
}: {
  icon: LucideIcon;
  title: string;
  /** Sits right after the title, e.g. a docs link. */
  addon?: React.ReactNode;
  meta?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex min-h-6 items-center gap-1.5">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <h3 className="text-eyebrow text-muted-foreground">{title}</h3>
        {addon}
        {meta && (
          <span className="text-[11px] text-muted-foreground">· {meta}</span>
        )}
        {action && <span className="ml-auto">{action}</span>}
      </div>
      {children}
    </div>
  );
}

export function AddAccountDialog({
  labelError,
  open,
  onOpenChange,
  noun,
  title,
  fields,
  onAdd,
  validate,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  noun: string;
  title: string;
  fields: AddField[];
  labelError?: GatewayCardProps["labelError"];
  onAdd: (values: Record<string, string>) => Promise<void>;
  validate?: (values: Record<string, string>) => Promise<ProviderValidation>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={validate ? "max-w-lg" : undefined}>
        {/* Unmounts on close, so the form resets each time. */}
        <AddAccountForm
          noun={noun}
          title={title}
          fields={fields}
          labelError={labelError}
          onAdd={onAdd}
          validate={validate}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function AddAccountForm({
  labelError,
  noun,
  title,
  fields,
  onAdd,
  validate,
  onClose,
}: {
  labelError?: GatewayCardProps["labelError"];
  noun: string;
  title: string;
  fields: AddField[];
  onAdd: (values: Record<string, string>) => Promise<void>;
  validate?: (values: Record<string, string>) => Promise<ProviderValidation>;
  onClose: () => void;
}) {
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const effective = React.useMemo(() => {
    const out: Record<string, string> = {};
    for (const f of fields) {
      if (f.options) out[f.name] = values[f.name] ?? f.options[0].value;
      else if (values[f.name] !== undefined) out[f.name] = values[f.name];
    }
    return out;
  }, [fields, values]);
  const shown = fields.filter((f) => !f.visible || f.visible(effective));
  const complete = shown.every((f) => f.optional || effective[f.name]?.trim());
  const typedLabel = effective.label?.trim();
  // Not while submitting: the refetched list already holds the account being added.
  const nameError = typedLabel && !submitting ? labelError?.(typedLabel) : undefined;

  // Debounced live validation: re-runs 600ms after the last keystroke on the
  // fields that affect reachability/auth, ignoring stale responses.
  type Settled = { key: string; state: ValidationState };
  const [settled, setSettled] = React.useState<Settled | null>(null);
  const checkKey = JSON.stringify([
    effective.kind,
    effective.base_url?.trim(),
    effective.api_key?.trim(),
  ]);
  const eligible =
    (effective.api_key?.trim().length ?? 0) >= 8 &&
    (effective.kind !== "openai_compat" ||
      /^https?:\/\/[^/\s]+/i.test(effective.base_url?.trim() ?? ""));
  React.useEffect(() => {
    if (!validate || !eligible) return;
    let stale = false;
    const t = setTimeout(() => {
      validate(effective)
        .then((result) => !stale && setSettled({ key: checkKey, state: { phase: "done", result } }))
        .catch(
          (err) =>
            !stale &&
            setSettled({
              key: checkKey,
              state: {
                phase: "error",
                message: err instanceof Error ? err.message : "Could not validate",
              },
            }),
        );
    }, 600);
    return () => {
      stale = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkKey, validate, eligible]);
  const check: ValidationState = !eligible
    ? { phase: "idle" }
    : settled?.key === checkKey
      ? settled.state
      : { phase: "checking" };
  const verified = !validate || (check.phase === "done" && check.result.ok);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onAdd(
        Object.fromEntries(
          shown.map((f) => [f.name, (effective[f.name] ?? "").trim()]),
        ),
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="contents">
      <DialogHeader className="bg-gradient-to-b from-muted/80 to-muted/30">
        <DialogTitle>Add {noun}</DialogTitle>
        <DialogDescription>
          Added to {title}. Secrets are stored encrypted and never shown again.
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {shown.map((f, i) =>
          f.options ? (
            <div key={f.name} className="space-y-1.5">
              <Label htmlFor={`add-${f.name}`}>{f.label}</Label>
              <Select
                value={effective[f.name]}
                onValueChange={(val) =>
                  setValues((v) => ({ ...v, [f.name]: val }))
                }
              >
                <SelectTrigger id={`add-${f.name}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {f.options.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <React.Fragment key={f.name}>
              <Field
                id={`add-${f.name}`}
                label={f.label}
                type={f.type}
                placeholder={f.placeholderFor?.(effective) ?? f.placeholder}
                autoFocus={i === 0}
                autoComplete="off"
                value={values[f.name] ?? ""}
                onChange={(e) =>
                  setValues((v) => ({ ...v, [f.name]: e.target.value }))
                }
              />
              {f.name === "label" && nameError && (
                <p role="alert" className="text-[11px] text-destructive">
                  {nameError}
                </p>
              )}
            </React.Fragment>
          ),
        )}
        {validate && <ProviderValidationPanel state={check} />}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!complete || !verified || !!nameError || submitting}>
          {submitting ? "Adding…" : `Add ${noun}`}
        </Button>
      </DialogFooter>
    </form>
  );
}
