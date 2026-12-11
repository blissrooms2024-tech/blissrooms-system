/**
 * Facts about prisma/schema.prisma the undo journal needs and the Prisma client doesn't expose at
 * run time. tests/undo.test.ts reads schema.prisma and fails if this falls out of step — add a
 * model or relation there, and the test says what to add here.
 */

/** Primary key of each model that doesn't use `id`. */
export const PRIMARY_KEYS: Record<string, string> = { Counter: "prefix", AppSetting: "key" };
export const pkOf = (model: string) => PRIMARY_KEYS[model] ?? "id";

/** Json columns — a NULL in one has to be written back as Prisma's DbNull. */
export const JSON_FIELDS: Record<string, readonly string[]> = {
  Room: ["furniture"],
  MoveInOutForm: ["photos", "conditions", "remarks"],
  MaintenanceRequest: ["photos", "workerBeforePhotos", "workerAfterPhotos", "quoteUrls", "receiptUrls"],
  UtilityBillRun: ["details"],
  ContractAmendment: ["changes"],
  ExpenseClaim: ["history"],
  UnitSetup: ["steps"],
  PurchaseRequest: ["history"],
  OwnerReport: ["data"],
};

/** Rows the database itself deletes along with a row (onDelete: Cascade): parent → children. */
export const CASCADES: Record<string, readonly { model: string; fk: string }[]> = {
  Property: [
    { model: "PropertyInfo", fk: "propertyId" },
    { model: "AccessCard", fk: "propertyId" },
    { model: "UtilityAccount", fk: "propertyId" },
    { model: "UtilityMeter", fk: "propertyId" },
    { model: "UtilityBillRun", fk: "propertyId" },
    { model: "PropertyNote", fk: "propertyId" },
    { model: "UnitSetup", fk: "propertyId" },
  ],
  UtilityMeter: [{ model: "MeterReading", fk: "meterId" }],
  UtilityBillRun: [
    { model: "MeterReading", fk: "runId" },
    { model: "UtilityCredit", fk: "runId" },
  ],
  Contract: [
    { model: "UtilityExemption", fk: "contractId" },
    { model: "UtilityCredit", fk: "contractId" },
  ],
  Meeting: [
    { model: "MeetingAttendee", fk: "meetingId" },
    { model: "MeetingNote", fk: "meetingId" },
    { model: "MeetingIssue", fk: "meetingId" },
  ],
  User: [
    { model: "MeetingAttendee", fk: "userId" },
    { model: "MeetingNote", fk: "authorId" },
    { model: "Todo", fk: "ownerId" },
  ],
  Building: [{ model: "PropertyNote", fk: "buildingId" }],
  RepairContractor: [{ model: "RepairContractorMember", fk: "contractorId" }],
};

/** Columns the database empties when the row they point at is deleted (onDelete: SetNull — also
 * every optional relation that doesn't say otherwise). */
export const SET_NULLS: Record<string, readonly { model: string; fk: string }[]> = {
  Building: [{ model: "Property", fk: "buildingId" }],
  Property: [
    { model: "Room", fk: "propertyId" },
    { model: "MaintenanceRequest", fk: "propertyId" },
  ],
  UtilityBillRun: [{ model: "Payment", fk: "utilityRunId" }],
  Expense: [
    { model: "ExpenseClaim", fk: "expenseId" },
    { model: "PurchaseRequest", fk: "expenseId" },
  ],
  UnitSetup: [{ model: "PurchaseRequest", fk: "setupId" }],
  RepairContractor: [{ model: "MaintenanceRequest", fk: "contractorId" }],
  RepairContractorMember: [{ model: "MaintenanceRequest", fk: "contractorMemberId" }],
  Room: [
    { model: "AccessCard", fk: "roomId" },
    { model: "UtilityMeter", fk: "roomId" },
    { model: "Contract", fk: "carparkRoomId" },
    { model: "Expense", fk: "roomId" },
    { model: "ExpenseClaim", fk: "roomId" },
    { model: "MaintenanceRequest", fk: "roomId" },
  ],
  User: [
    { model: "MeetingIssue", fk: "ownerId" },
    { model: "MeetingIssue", fk: "followUpId" },
    { model: "Todo", fk: "createdById" },
    { model: "TodoRepeat", fk: "ownerId" },
    { model: "TodoRepeat", fk: "createdById" },
    { model: "Contract", fk: "tenantId" },
    { model: "MoveInOutForm", fk: "tenantId" },
    { model: "Room", fk: "currentTenantId" },
  ],
  Meeting: [{ model: "MeetingIssue", fk: "doneMeetingId" }],
};

/** Models with the ones others point at first — the order deleted rows are put back in (and
 * the reverse, the order created rows are taken away in). */
export const MODEL_ORDER: readonly string[] = [
  "User",
  "Building",
  "Meeting",
  "AppSetting",
  "VacancyListing",
  "Property",
  "Room",
  "Contract",
  "UtilityBillRun",
  "Payment",
  "Commission",
  "Expense",
  "ExpenseClaim",
  "OwnerReport",
  "CommissionPayout",
  "RepairPayout",
  "RepairContractor",
  "RepairContractorMember",
  "MaintenanceRequest",
  "MoveInOutForm",
  "Voucher",
  "WarningLetter",
  "ContractAmendment",
  "RenewalFollowUp",
  "PropertyInfo",
  "AccessCard",
  "UtilityAccount",
  "UtilityMeter",
  "MeterReading",
  "UtilityExemption",
  "UtilityCredit",
  "MeetingAttendee",
  "MeetingNote",
  "MeetingIssue",
  "Todo",
  "TodoRepeat",
  "PropertyNote",
  "UnitSetup",
  "PurchaseRequest",
];

/** Not journalled: the logs themselves, sequence counters (a code once handed out stays used),
 * and the email log (an email that went out stays sent). */
export const NOT_JOURNALLED = new Set(["ActivityLog", "UndoJournal", "Counter", "Log"]);
