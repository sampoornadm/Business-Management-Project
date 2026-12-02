"use client";

import {
  TENDER_CATEGORIES,
  TENDER_EVALUATION_CRITERIA,
  TENDER_EVALUATION_CRITERIA_LABELS,
  TENDER_PRIORITIES,
  TENDER_TYPES,
  type CreateTenderInput,
  type TenderKind,
} from "@bmp/types";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CITIES_BY_STATE,
  Form,
  FormActions,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  INDIA_STATES,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  type IndiaState,
} from "@bmp/ui";
import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { CreateOrganizationDialog } from "@/components/organizations/create-organization-dialog";
import { useOrganizations } from "@/hooks/use-organizations";

// `lang="en-IN"` is a best-effort nudge for browsers that respect it (Firefox); Chrome/Edge/
// Safari render <input type="date">/"datetime-local" text in the browser's own UI language
// regardless — there's no per-element override for that, native inputs have no format API.
const optionalNumericString = z
  .string()
  .optional()
  .refine(
    (value) => !value || (!Number.isNaN(Number(value)) && Number(value) >= 0),
    "Must be a non-negative number",
  );

// Every field is kept as a plain string here (matching real <input> values) —
// numeric conversion happens in toCreateTenderInput() below, not via a zod
// `.transform()`, because RHF's 3-generic resolver typing for input/output
// splits doesn't reliably line up with the zodResolver version this project
// uses. Simpler to keep one flat string-typed shape end to end.
// Only tenderNumber/title/clientId are required. The rest are blank-able on purpose: a tender
// auto-created from a document keeps whatever the document didn't state as an empty field, and
// this same form is how the user fills those in later — so it must be able to save with them
// still blank. See the Tender model and incoming-tender-mapper.
//
// tenderNumber's requiredness is parameterized: a BUDGETARY tender's number is server-generated
// (see TenderForm's `kind` prop below), so the field is hidden and must not block submission.
// `requireTenderNumber` is a plain boolean (not a literal type), so TS can't narrow the ternary
// below to one branch — the inferred TenderFormValues.tenderNumber is `string | undefined` in
// both cases. toCreateTenderInput() coerces that back to a definite string with `?? ""`.
function tenderFormSchema(requireTenderNumber: boolean) {
  return z.object({
    tenderNumber: requireTenderNumber
      ? z.string().min(1, "Required").max(100)
      : z.string().max(100).optional(),
    title: z.string().min(1, "Required").max(300),
    clientId: z.string().min(1, "Select a client"),
    department: z.string().max(150).optional(),
    type: z.string().optional(),
    category: z.string().optional(),
    location: z.string().max(200).optional(),
    state: z.string().max(100).optional(),
    estimatedCost: optionalNumericString,
    emdAmount: optionalNumericString,
    tenderFee: optionalNumericString,
    documentFee: optionalNumericString,
    submissionDate: z.string().optional(),
    openingDate: z.string().optional(),
    validityPeriodDays: optionalNumericString,
    deliveryPeriodDays: optionalNumericString,
    priority: z.enum(TENDER_PRIORITIES),
    notes: z.string().optional(),
    dealingOfficerName: z.string().optional(),
    dealingOfficerEmail: z.string().optional(),
    dealingOfficerPhone: z.string().optional(),
    evaluationCriteria: z.union([z.enum(TENDER_EVALUATION_CRITERIA), z.literal("")]).optional(),
  });
}

export type TenderFormValues = z.infer<ReturnType<typeof tenderFormSchema>>;

function toOptionalNumber(value: string | undefined): number | undefined {
  return value ? Number(value) : undefined;
}

export function toCreateTenderInput(values: TenderFormValues): CreateTenderInput {
  return {
    ...values,
    // TenderFormValues.tenderNumber is `string | undefined` regardless of kind (see
    // tenderFormSchema above — TS can't narrow the ternary on a plain boolean param), but
    // CreateTenderInput.tenderNumber is a required string. Coerce to "" for a BUDGETARY tender,
    // where the field is hidden and the server generates the real number anyway.
    tenderNumber: values.tenderNumber ?? "",
    // `|| undefined` throughout: an untouched input is "" and must be sent as absent, so it
    // stores as NULL. Sending "" would persist an empty string that reads as a real value.
    department: values.department || undefined,
    type: values.type || undefined,
    category: values.category || undefined,
    location: values.location || undefined,
    state: values.state || undefined,
    estimatedCost: toOptionalNumber(values.estimatedCost),
    emdAmount: toOptionalNumber(values.emdAmount),
    tenderFee: toOptionalNumber(values.tenderFee),
    documentFee: toOptionalNumber(values.documentFee),
    validityPeriodDays: toOptionalNumber(values.validityPeriodDays),
    deliveryPeriodDays: toOptionalNumber(values.deliveryPeriodDays),
    notes: values.notes || undefined,
    submissionDate: values.submissionDate || undefined,
    openingDate: values.openingDate || undefined,
    dealingOfficerName: values.dealingOfficerName || undefined,
    dealingOfficerEmail: values.dealingOfficerEmail || undefined,
    dealingOfficerPhone: values.dealingOfficerPhone || undefined,
    evaluationCriteria: values.evaluationCriteria || undefined,
  };
}

const DEFAULT_VALUES: TenderFormValues = {
  tenderNumber: "",
  title: "",
  department: "",
  clientId: "",
  // Most tenders on this system come through SAIL's registered-vendor
  // SRM/e-Procurement process, not an open public tender — LIMITED is the
  // common case, and it's still just a default the user can change.
  type: "LIMITED",
  category: "",
  location: "Kolkata",
  state: "West Bengal",
  estimatedCost: "0.00",
  emdAmount: "0.00",
  tenderFee: "0.00",
  documentFee: "0.00",
  submissionDate: "",
  openingDate: "",
  validityPeriodDays: "",
  deliveryPeriodDays: "120",
  priority: "MEDIUM",
  notes: "",
  dealingOfficerName: "",
  dealingOfficerEmail: "",
  dealingOfficerPhone: "",
  evaluationCriteria: "",
};

export interface TenderFormProps {
  defaultValues?: Partial<TenderFormValues>;
  onSubmit: (values: TenderFormValues) => Promise<void>;
  isSubmitting?: boolean;
  submitLabel?: string;
  /** Client name detected from document extraction but not matched to an existing organization. */
  suggestedClientName?: string;
  /** Purely presentational — hides the Tender Number field for a budgetary quotation (the server
   *  generates it). Not part of the form's own values; the edit page never passes this, so
   *  editing an existing tender is unaffected. */
  kind?: TenderKind;
  /** Terms & Notes that finished being cleaned up after the form was already mounted (the AI pass
   *  runs as a background job — see useTenderNotesJob). Set through a prop rather than a remount
   *  so the rest of the user's in-progress edits survive. */
  notesOverride?: string;
  /** Shown above the Terms & Notes box, e.g. the AI cleanup's progress bar. */
  notesStatus?: ReactNode;
}

export function TenderForm({
  defaultValues,
  onSubmit,
  isSubmitting = false,
  submitLabel = "Save",
  suggestedClientName,
  kind = "TENDER",
  notesOverride,
  notesStatus,
}: TenderFormProps) {
  const organizationsQuery = useOrganizations({ pageSize: 100 });

  const form = useForm<TenderFormValues>({
    resolver: zodResolver(tenderFormSchema(kind !== "BUDGETARY")),
    defaultValues: { ...DEFAULT_VALUES, ...defaultValues },
  });
  const watchedState = form.watch("state");

  useEffect(() => {
    // Only when it actually arrives — an undefined override must never blank the field, and the
    // cleaned text must never replace notes the user edited while it was being prepared.
    if (notesOverride === undefined) return;
    if ((form.getValues("notes") ?? "") !== (defaultValues?.notes ?? "")) return;
    form.setValue("notes", notesOverride);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- defaultValues is fixed for this mount (see key in the parent)
  }, [notesOverride, form]);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Basic information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {kind !== "BUDGETARY" && (
                <FormField
                  control={form.control}
                  name="tenderNumber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Tender number</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
              <FormField
                control={form.control}
                name="department"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Department</FormLabel>
                    <FormControl>
                      <Input {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Title</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Client &amp; classification</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <FormField
              control={form.control}
              name="clientId"
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-center justify-between">
                    <FormLabel>Client</FormLabel>
                    <CreateOrganizationDialog
                      trigger={
                        <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs">
                          + New organization
                        </Button>
                      }
                      defaultName={suggestedClientName}
                      onCreated={(organization) => field.onChange(organization.id)}
                    />
                  </div>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Select a client organization" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {organizationsQuery.data?.items.map((org) => (
                        <SelectItem key={org.id} value={org.id}>
                          {org.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormField
                control={form.control}
                name="type"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Type</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Select type" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {TENDER_TYPES.map((type) => (
                          <SelectItem key={type} value={type}>
                            {type}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="category"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Category</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Select category" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {TENDER_CATEGORIES.map((category) => (
                          <SelectItem key={category} value={category}>
                            {category}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="priority"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Priority</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {TENDER_PRIORITIES.map((priority) => (
                          <SelectItem key={priority} value={priority}>
                            {priority}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="evaluationCriteria"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Evaluation criteria</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Not stated" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {TENDER_EVALUATION_CRITERIA.map((criteria) => (
                          <SelectItem key={criteria} value={criteria}>
                            {TENDER_EVALUATION_CRITERIA_LABELS[criteria]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="state"
                render={({ field }) => {
                  // Falls back to showing the raw value as its own option when
                  // editing an existing tender whose state predates this
                  // curated list — otherwise a Radix Select with no matching
                  // SelectItem silently renders blank (see CLAUDE.md gotcha).
                  const options =
                    field.value && !(INDIA_STATES as readonly string[]).includes(field.value)
                      ? [field.value, ...INDIA_STATES]
                      : INDIA_STATES;
                  return (
                    <FormItem>
                      <FormLabel>State</FormLabel>
                      <Select
                        onValueChange={(value) => {
                          field.onChange(value);
                          form.setValue("location", "");
                        }}
                        value={field.value}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Select state" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {options.map((state) => (
                            <SelectItem key={state} value={state}>
                              {state}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  );
                }}
              />
              <FormField
                control={form.control}
                name="location"
                render={({ field }) => {
                  const cities = CITIES_BY_STATE[watchedState as IndiaState] ?? [];
                  const options =
                    field.value && !cities.includes(field.value) ? [field.value, ...cities] : cities;
                  return (
                    <FormItem>
                      <FormLabel>City</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value} disabled={options.length === 0}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder={options.length ? "Select city" : "Select a state first"} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {options.map((city) => (
                            <SelectItem key={city} value={city}>
                              {city}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  );
                }}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Dealing officer</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField
              control={form.control}
              name="dealingOfficerName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Name</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="dealingOfficerEmail"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input type="email" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="dealingOfficerPhone"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Phone</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Financials</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="estimatedCost"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Estimated cost</FormLabel>
                  <FormControl>
                    <Input type="number" step="0.01" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="emdAmount"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>EMD amount</FormLabel>
                  <FormControl>
                    <Input type="number" step="0.01" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="tenderFee"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Tender fee</FormLabel>
                  <FormControl>
                    <Input type="number" step="0.01" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="documentFee"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Document fee</FormLabel>
                  <FormControl>
                    <Input type="number" step="0.01" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Dates</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField
              control={form.control}
              name="submissionDate"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Submission date &amp; time</FormLabel>
                  <FormControl>
                    <Input type="datetime-local" lang="en-IN" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="openingDate"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Opening date</FormLabel>
                  <FormControl>
                    <Input type="date" lang="en-IN" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="validityPeriodDays"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Validity (days)</FormLabel>
                  <FormControl>
                    <Input type="number" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="deliveryPeriodDays"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Delivery period (days after PO)</FormLabel>
                  <FormControl>
                    <Input type="number" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Terms &amp; Notes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {notesStatus}
            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Textarea
                      rows={14}
                      placeholder="Note / NIT / ITT text captured from the document. Edit freely to remove anything unnecessary."
                      className="font-mono text-xs"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        <FormActions onCancel={() => window.history.back()}>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Saving…" : submitLabel}
          </Button>
        </FormActions>
      </form>
    </Form>
  );
}
