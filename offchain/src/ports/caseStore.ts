import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { NodeState } from "../contract/types.js";

export type CaseStatus = "initialized" | "active" | "compensated" | "uncompensated" | "refunded";

export interface CaseRecord {
  caseId: string;
  sttUnit: string;
  buyerAddress: string;
  sellerAddress: string;
  thirdPartyAddresses: string[];
  hashBpmn: string;
  latestTxHash: string;
  currentWorkflow: NodeState;
  latestArtifactCid?: string;
  status: CaseStatus;
  createdAt: string;
  updatedAt: string;
}

export type CaseRecordPatch = Partial<Omit<CaseRecord, "caseId" | "sttUnit" | "createdAt">>;

/**
 * Persistence seam for tracking off-chain BPMN enactment case metadata
 * (such as staked seller refund addresses, human-readable caseIds, and latest tx hashes).
 */
export interface ICaseStore {
  save(record: CaseRecord): Promise<void>;
  getByCaseId(caseId: string): Promise<CaseRecord | undefined>;
  getBySttUnit(sttUnit: string): Promise<CaseRecord | undefined>;
  list(): Promise<CaseRecord[]>;
  updateByCaseId(caseId: string, patch: CaseRecordPatch): Promise<CaseRecord | undefined>;
  updateBySttUnit(sttUnit: string, patch: CaseRecordPatch): Promise<CaseRecord | undefined>;
}

export interface InMemoryCaseStoreOptions {
  /** Optional JSON file path for lightweight persistence across restarts. */
  filePath?: string;
}

/**
 * Default in-memory `ICaseStore` adapter with optional JSON file persistence.
 */
export class InMemoryCaseStore implements ICaseStore {
  private readonly byCaseId = new Map<string, CaseRecord>();
  private readonly bySttUnit = new Map<string, string>();
  private readonly filePath?: string;

  constructor(options: InMemoryCaseStoreOptions = {}) {
    this.filePath = options.filePath;
    if (this.filePath) {
      this.loadFromDisk(this.filePath);
    }
  }

  async save(record: CaseRecord): Promise<void> {
    const copy = structuredClone(record);
    this.byCaseId.set(copy.caseId, copy);
    this.bySttUnit.set(copy.sttUnit, copy.caseId);
    this.persistToDisk();
  }

  async getByCaseId(caseId: string): Promise<CaseRecord | undefined> {
    const record = this.byCaseId.get(caseId);
    return record ? structuredClone(record) : undefined;
  }

  async getBySttUnit(sttUnit: string): Promise<CaseRecord | undefined> {
    const caseId = this.bySttUnit.get(sttUnit);
    if (!caseId) {
      return undefined;
    }
    return this.getByCaseId(caseId);
  }

  async list(): Promise<CaseRecord[]> {
    return [...this.byCaseId.values()].map((record) => structuredClone(record));
  }

  async updateByCaseId(caseId: string, patch: CaseRecordPatch): Promise<CaseRecord | undefined> {
    const existing = this.byCaseId.get(caseId);
    if (!existing) {
      return undefined;
    }
    const updated: CaseRecord = {
      ...existing,
      ...patch,
      updatedAt: patch.updatedAt ?? new Date().toISOString(),
    };
    this.byCaseId.set(caseId, updated);
    this.persistToDisk();
    return structuredClone(updated);
  }

  async updateBySttUnit(sttUnit: string, patch: CaseRecordPatch): Promise<CaseRecord | undefined> {
    const caseId = this.bySttUnit.get(sttUnit);
    if (!caseId) {
      return undefined;
    }
    return this.updateByCaseId(caseId, patch);
  }

  private loadFromDisk(filePath: string): void {
    if (!existsSync(filePath)) {
      return;
    }
    const raw = readFileSync(filePath, "utf-8").trim();
    if (!raw) {
      return;
    }
    const parsed = JSON.parse(raw) as CaseRecord[];
    if (!Array.isArray(parsed)) {
      throw new Error(`Invalid case store JSON file at "${filePath}": expected an array`);
    }
    for (const record of parsed) {
      this.byCaseId.set(record.caseId, record);
      this.bySttUnit.set(record.sttUnit, record.caseId);
    }
  }

  private persistToDisk(): void {
    if (!this.filePath) {
      return;
    }
    const dir = dirname(this.filePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    const records = [...this.byCaseId.values()];
    writeFileSync(this.filePath, JSON.stringify(records, null, 2), "utf-8");
  }
}
