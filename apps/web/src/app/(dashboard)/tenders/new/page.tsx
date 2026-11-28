"use client";

import {
  TENDER_CATEGORIES,
  TENDER_KIND_LABELS,
  TENDER_TYPES,
  type ApiResponse,
  type BoqDto,
  type CommitBoqItemInput,
  type ExtractedTenderItem,
  type TenderExtractionResultDto,
  type TenderKind,
} from "@bmp/types";
import {
  Button,
  Card,
  CardContent,
  CITIES_BY_STATE,
  INDIA_STATES,
  PageHeader,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
  useToast,
  type IndiaState,
} from "@bmp/ui";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { TenderForm, toCreateTenderInput, type TenderFormValues } from "@/components/tenders/tender-form";
import { useCreateTender, useExtractTenderFromDocument, useTenderNotesJob } from "@/hooks/use-tenders";
import { apiClient } from "@/lib/axios";

// TENDER_TYPES/TENDER_CATEGORIES are curated suggestions, but tender-form.tsx
// renders them as a closed Radix <Select> (no free-text SelectItem) — passing
// through an extracted value with no matching option renders the Select
// blank rather than showing the placeholder (see CLAUDE.md's Radix Select
// sentinel gotcha), so only pre-fill on an exact case-insensitive match.
function matchCuratedOption(value: string | undefined, options: readonly string[]): string | undefined {
  if (!value) return undefined;
  return options.find((option) => option.toLowerCase() === value.toLowerCase());
}

// TENDER_CATEGORIES is a construction-industry taxonomy (civil/road/building/
// water supply) that doesn't have a clean match for industrial spare-parts
// procurement (flanges, gaskets, elbows...), so extraction never confidently
// hits one directly. This is a lightweight keyword fallback over the item/
// description text, not a real classifier — "OTHER" whenever nothing hits.
const CATEGORY_KEYWORDS: Record<string, string[]> = {
  MECHANICAL: [
    "flange", "elbow", "gasket", "coupling", "nipple", "bearing", "valve",
    "pipe", "tube", "fitting", "nut", "bolt", "bracket", "seal", "hose",
  ],
  ELECTRICAL: ["cable", "wire", "motor", "transformer", "switch", "relay", "breaker", "panel", "lamp", "bulb"],
  CIVIL: ["cement", "concrete", "brick", "aggregate", "rebar", "reinforcement"],
  ROAD: ["bitumen", "asphalt"],
  BUILDING: ["paint", "varnish", "coating", "tile", "door", "window"],
  WATER_SUPPLY: ["pump"],
};

function inferCategory(text: string): string | undefined {
  const lower = text.toLowerCase();
  let best: { category: string; hits: number } | undefined;
  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    const hits = keywords.filter((keyword) => lower.includes(keyword)).length;
    if (hits > 0 && (!best || hits > best.hits)) best = { category, hits };
  }
  return best?.category ?? "OTHER";
}

function toFormDefaults(result: TenderExtractionResultDto): Partial<TenderFormValues> {
  const { fields } = result;
  const defaults: Partial<TenderFormValues> = {};

  if (fields.tenderNumber) defaults.tenderNumber = fields.tenderNumber;
  if (fields.title) defaults.title = fields.title;
  if (fields.department) defaults.department = fields.department;
  if (fields.notes) defaults.notes = fields.notes;
  if (fields.evaluationCriteria) defaults.evaluationCriteria = fields.evaluationCriteria;
  if (fields.dealingOfficerName) defaults.dealingOfficerName = fields.dealingOfficerName;
  if (fields.dealingOfficerEmail) defaults.dealingOfficerEmail = fields.dealingOfficerEmail;
  if (fields.dealingOfficerPhone) defaults.dealingOfficerPhone = fields.dealingOfficerPhone;
  if (fields.estimatedCost !== undefined) defaults.estimatedCost = String(fields.estimatedCost);
  if (fields.emdAmount !== undefined) defaults.emdAmount = String(fields.emdAmount);
  if (fields.tenderFee !== undefined) defaults.tenderFee = String(fields.tenderFee);
  if (fields.documentFee !== undefined) defaults.documentFee = String(fields.documentFee);
  if (fields.validityPeriodDays !== undefined) {
    defaults.validityPeriodDays = String(fields.validityPeriodDays);
  }
  // Submission date is now a datetime-local field — only prefill it when extraction found a real
  // time too (never guess one); a date-only extraction leaves the field blank for the user to pick.
  const submissionDateTime = fields.submissionDate?.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (submissionDateTime) {
    defaults.submissionDate = `${submissionDateTime[1]}T${submissionDateTime[2]}`;
  }
  if (fields.openingDate && /^\d{4}-\d{2}-\d{2}/.test(fields.openingDate)) {
    defaults.openingDate = fields.openingDate.slice(0, 10);
  }

  const type = matchCuratedOption(fields.type, TENDER_TYPES);
  if (type) defaults.type = type;

  const category =
    matchCuratedOption(fields.category, TENDER_CATEGORIES) ??
    inferCategory([fields.description, ...result.items.map((item) => item.description)].filter(Boolean).join(" "));
  if (category) defaults.category = category;

  // Location/state are now closed Selects (India state + city picker), so
  // pre-filling with an uncurated extracted value would hit the same
  // blank-Select gotcha noted above — only pre-fill on a curated match.
  const state = matchCuratedOption(fields.state, INDIA_STATES);
  if (state) defaults.state = state;
  const location = state ? matchCuratedOption(fields.location, CITIES_BY_STATE[state as IndiaState] ?? []) : undefined;
  if (location) defaults.location = location;

  if (result.suggestedClientId) defaults.clientId = result.suggestedClientId;

  return defaults;
}

/**
 * Progress of the background AI cleanup. A document with recognised sections reports real steps; a
 * single-call cleanup has nothing to count, so the full bar just pulses.
 */
function NotesProgress({ completed, total }: { completed: number; total: number }) {
  return (
    <div className="space-y-2" role="status">
      <p className="text-sm text-muted-foreground">
        AI is tidying Terms &amp; Notes
        {total > 1 ? ` — section ${Math.min(completed + 1, total)} of ${total}` : "…"}
        <span className="block text-xs">
          You can keep filling the form. Edits you make to the notes are kept. Creating the tender now saves the text as
          it stands.
        </span>
      </p>
      {/* Not a native <progress>: some browsers ignore the theme colour on it. */}
      <div
        role="progressbar"
        aria-label="AI notes cleanup progress"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={total > 1 ? completed : undefined}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn(
            "h-full w-full origin-left rounded-full bg-primary transition-transform duration-300",
            // Nothing to count on a single-call cleanup: pulse to show the work is live.
            total <= 1 && "animate-pulse",
          )}
          style={{ transform: `scaleX(${total > 1 ? Math.max(completed / total, 0.04) : 1})` }}
        />
      </div>
    </div>
  );
}

export default function NewTenderPage() {
  const router = useRouter();
  const { toast } = useToast();
  const createTender = useCreateTender();
  const extract = useExtractTenderFromDocument();

  const [kind, setKind] = useState<TenderKind>("TENDER");
  const [defaultValues, setDefaultValues] = useState<Partial<TenderFormValues>>();
  const [formKey, setFormKey] = useState(0);
  const [hint, setHint] = useState<string>();
  const [suggestedClientName, setSuggestedClientName] = useState<string>();
  const [extractedItems, setExtractedItems] = useState<ExtractedTenderItem[]>([]);
  const [extractedFile, setExtractedFile] = useState<File>();
  const [isCommittingItems, setIsCommittingItems] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [notesJobId, setNotesJobId] = useState<string>();
  // Only the recognized SAIL/IISCO template gets the deterministic-first per-section notes
  // pipeline (see tender-notes-sections.parser.ts) — for that template, turning this off skips
  // the LLM cleanup pass entirely (regex-only). Every other document keeps going through the LLM
  // regardless of this toggle, same as before. Either way the form fills immediately now; the
  // cleanup only decides whether a polished version of Terms & Notes arrives afterwards.
  const [aiNotesEnabled, setAiNotesEnabled] = useState(true);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Terms & Notes are cleaned up by the LLM in the background — the extract response already
  // carried the raw text, so the form is usable the whole time and this just swaps in the better
  // version when it lands. Applied through a prop rather than a remount so it cannot discard
  // whatever the user has typed in the meantime (see TenderForm's notesOverride).
  const notesJob = useTenderNotesJob(notesJobId);
  const cleanedNotes = notesJob.data?.status === "ready" ? notesJob.data.notes : undefined;

  const notesProgress =
    notesJobId && !notesJob.isError ? (
      <NotesProgress completed={notesJob.data?.completedSteps ?? 0} total={notesJob.data?.totalSteps ?? 1} />
    ) : undefined;

  useEffect(() => {
    if (!notesJob.isError) return;
    setNotesJobId(undefined);
    setHint((prev) =>
      [prev, "AI notes cleanup was lost — Terms & Notes are the raw extracted text."].filter(Boolean).join(" "),
    );
  }, [notesJob.isError]);

  useEffect(() => {
    if (notesJob.data?.status !== "ready") return;
    setNotesJobId(undefined);
    const jobWarnings = notesJob.data.warnings;
    if (jobWarnings.length > 0) setHint((prev) => [prev, ...jobWarnings].filter(Boolean).join(" "));
  }, [notesJob.data]);

  async function handleFileSelected(file: File) {
    setHint(undefined);
    try {
      const result = await extract.mutateAsync({ file, aiNotesEnabled });
      setDefaultValues(toFormDefaults(result));
      setNotesJobId(result.notesJobId);
      setExtractedItems(result.items);
      setExtractedFile(file);
      // Bumping the key forces TenderForm (and its react-hook-form instance)
      // to remount, since RHF only reads defaultValues on mount.
      setFormKey((key) => key + 1);

      setSuggestedClientName(
        result.suggestedClientName && !result.suggestedClientId ? result.suggestedClientName : undefined,
      );

      const hints: string[] = [...result.warnings];
      if (result.suggestedClientName && !result.suggestedClientId) {
        hints.push(
          `Detected client "${result.suggestedClientName}" — select an existing organization or use "+ New organization" below.`,
        );
      }
      if (hints.length > 0) setHint(hints.join(" "));

      toast({
        title: "Fields extracted from document",
        description: result.notesJobId
          ? "Review the pre-filled form — Terms & Notes are still being tidied up in the background."
          : "Review the pre-filled form before creating the tender.",
      });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Could not extract from document",
        description: error instanceof Error ? error.message : "Please try again or enter details manually.",
      });
    }
  }

  async function handleSubmit(values: TenderFormValues) {
    try {
      const tender = await createTender.mutateAsync({ ...toCreateTenderInput(values), kind });

      // The source document itself is only ever held in browser memory up to
      // this point (see the upload card's own "Nothing is saved until you
      // review and submit" copy) — save it as the tender's NIT now that the
      // tender exists to attach it to. Same non-blocking pattern as the BOQ
      // commit below: a second call, not a transaction, so a failure here
      // doesn't lose the tender — just toast and let the user re-upload it
      // from the tender's Documents tab.
      if (extractedFile) {
        try {
          const formData = new FormData();
          formData.append("file", extractedFile);
          formData.append("documentType", "NIT");
          await apiClient.post(`/tenders/${tender.id}/documents`, formData, {
            headers: { "Content-Type": "multipart/form-data" },
          });
        } catch (error) {
          toast({
            variant: "destructive",
            title: "Tender created, but the document could not be saved",
            description:
              error instanceof Error
                ? error.message
                : "Upload it from the tender's Documents tab instead.",
          });
        }
      }

      // Items extracted from a document are committed as the tender's first
      // BOQ right away — no separate upload/parse/commit trip. Rate is left
      // unset (no price is known yet); this is a second call, not one
      // transaction, so if it fails the tender still exists and the BOQ can
      // be added from its detail page's existing BOQ tab.
      if (extractedItems.length > 0) {
        setIsCommittingItems(true);
        try {
          const items: CommitBoqItemInput[] = extractedItems.map((item, index) => ({
            tempId: String(index),
            itemCode: item.itemCode,
            description: item.description,
            unit: item.unit,
            quantity: item.quantity,
          }));
          await apiClient.post<ApiResponse<BoqDto>>(`/tenders/${tender.id}/boq`, { items });
        } catch (error) {
          toast({
            variant: "destructive",
            title: "Tender created, but the items could not be saved",
            description:
              error instanceof Error
                ? error.message
                : "Add the BOQ from the tender's BOQ tab instead.",
          });
          router.push(`/tenders/${tender.id}`);
          return;
        } finally {
          setIsCommittingItems(false);
        }
      }

      toast({ title: "Tender created" });
      router.push(`/tenders/${tender.id}`);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Could not create tender",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="New tender" description="Create a new tender record." />

      <Card>
        <CardContent className="flex items-center gap-2 pt-6">
          {(["TENDER", "BUDGETARY"] as const).map((option) => (
            <Button
              key={option}
              type="button"
              variant={kind === option ? "default" : "outline"}
              size="sm"
              onClick={() => setKind(option)}
            >
              {TENDER_KIND_LABELS[option]}
            </Button>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <p className="text-sm font-medium">Auto-fill from a tender document (optional)</p>
          <p className="text-sm text-muted-foreground">
            Upload a bid invitation / NIT / terms sheet / quotation form (PDF, Word or Excel) to pre-fill the form below using a local AI model.
            Nothing is saved until you review and submit.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={aiNotesEnabled} onCheckedChange={setAiNotesEnabled} disabled={extract.isPending} />
            Use AI to refine Terms &amp; Notes
            <span className="text-muted-foreground">
              — off skips the LLM for a recognized SAIL/IISCO document (near-instant instead of ~1 min)
            </span>
          </label>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!extract.isPending) setIsDraggingFile(true);
            }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFile(false);
              if (extract.isPending) return;
              const file = e.dataTransfer.files?.[0];
              if (file) void handleFileSelected(file);
            }}
            onClick={() => !extract.isPending && fileInputRef.current?.click()}
            className={cn(
              "flex cursor-pointer flex-col items-center gap-2 rounded-md border-2 border-dashed p-6 text-center transition-colors",
              isDraggingFile ? "border-primary bg-primary/5" : "border-muted-foreground/25",
              extract.isPending && "cursor-not-allowed opacity-60",
            )}
          >
            {extract.isPending ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Extracting fields — this can take up to a minute…
              </div>
            ) : (
              <p className="text-sm">
                Drag and drop a PDF, Word or Excel file here, or{" "}
                <span className="font-medium text-primary underline underline-offset-2">choose a file</span>
              </p>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.xlsx"
              disabled={extract.isPending}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileSelected(file);
                e.target.value = "";
              }}
              className="hidden"
            />
          </div>
          {notesProgress}
          {hint && <p className="text-sm text-amber-600 dark:text-amber-500">{hint}</p>}
        </CardContent>
      </Card>

      {extractedItems.length > 0 && (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <div>
              <p className="text-sm font-medium">Items found in document ({extractedItems.length})</p>
              <p className="text-sm text-muted-foreground">
                These will be saved as the tender&apos;s BOQ when you create the tender. No rate is
                set yet — price them once you have all the items in hand, from the tender&apos;s BOQ
                tab.
              </p>
            </div>
            <div className="max-h-72 overflow-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item code</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Qty</TableHead>
                    <TableHead>Unit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {extractedItems.map((item, index) => (
                    <TableRow key={`${item.itemCode}-${index}`}>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{item.itemCode}</TableCell>
                      <TableCell className="max-w-md text-sm">{item.description}</TableCell>
                      <TableCell>{item.quantity ?? ""}</TableCell>
                      <TableCell>{item.unit ?? ""}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      <TenderForm
        key={`${formKey}-${kind}`}
        kind={kind}
        defaultValues={defaultValues}
        onSubmit={handleSubmit}
        isSubmitting={createTender.isPending || isCommittingItems}
        submitLabel="Create tender"
        suggestedClientName={suggestedClientName}
        notesOverride={cleanedNotes}
        notesStatus={notesProgress}
      />
    </div>
  );
}
