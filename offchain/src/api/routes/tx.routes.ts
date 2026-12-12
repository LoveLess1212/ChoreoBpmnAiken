import { type NextFunction, type Request, type Response, Router } from "express";
import type { NodeState, StartTxParams, UtxoRef } from "../../contract/types.js";
import {
  type EnactmentService,
  ServiceError,
  type ServiceTaskInput,
  type ServiceTerminateInput,
  type SubmitTxInput,
  serializeBuildTxResult,
} from "../../service/enactmentService.js";

function assertRecord(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ServiceError("Request body must be a JSON object", 400);
  }
  return body as Record<string, unknown>;
}

function requireString(obj: Record<string, unknown>, field: string): string {
  const val = obj[field];
  if (typeof val !== "string" || val.trim().length === 0) {
    throw new ServiceError(`Field "${field}" must be a non-empty string`, 400);
  }
  return val.trim();
}

function optionalString(obj: Record<string, unknown>, field: string): string | undefined {
  const val = obj[field];
  if (val === undefined || val === null) {
    return undefined;
  }
  if (typeof val !== "string") {
    throw new ServiceError(`Field "${field}" must be a string`, 400);
  }
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseStringArray(obj: Record<string, unknown>, field: string): string[] | undefined {
  const val = obj[field];
  if (val === undefined || val === null) {
    return undefined;
  }
  if (!Array.isArray(val) || !val.every((item) => typeof item === "string")) {
    throw new ServiceError(`Field "${field}" must be an array of strings`, 400);
  }
  return val;
}

function parseWorkflow(raw: unknown): NodeState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ServiceError('Field "workflow" must be an object', 400);
  }
  const wf = raw as Record<string, unknown>;
  const current = requireString(wf, "current");
  const incoming = parseStringArray(wf, "incoming");
  const outgoing = parseStringArray(wf, "outgoing");
  return {
    current,
    ...(incoming !== undefined ? { incoming } : {}),
    ...(outgoing !== undefined ? { outgoing } : {}),
  };
}

function parseUtxoRefField(raw: unknown): string | UtxoRef | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw === "string") {
    return raw.trim();
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const ref = raw as Record<string, unknown>;
    if (typeof ref.txHash === "string" && typeof ref.outputIndex === "number") {
      return { txHash: ref.txHash, outputIndex: ref.outputIndex };
    }
  }
  throw new ServiceError(
    'Field "utxoRef" must be "<txHash>#<outputIndex>" or { txHash, outputIndex }',
    400,
  );
}

function asyncHandler(
  fn: (req: Request, res: Response) => Promise<void>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    void fn(req, res).catch(next);
  };
}

export function createTxRouter(service: EnactmentService): Router {
  const router = Router();

  router.post(
    "/start",
    asyncHandler(async (req, res) => {
      const body = assertRecord(req.body);
      const workflow = parseWorkflow(body.workflow);
      if (workflow.incoming !== undefined) {
        throw new ServiceError(
          "Start workflow must not have incoming tasks (incoming must be omitted)",
          400,
        );
      }
      if (!workflow.outgoing || workflow.outgoing.length === 0) {
        throw new ServiceError("Start workflow must include at least one outgoing task hash", 400);
      }

      const params: StartTxParams = {
        buyerAddress: requireString(body, "buyerAddress"),
        sellerAddress: requireString(body, "sellerAddress"),
        hashBpmn: requireString(body, "hashBpmn"),
        workflow: {
          current: workflow.current,
          outgoing: workflow.outgoing,
        },
        ...(parseStringArray(body, "thirdPartyAddresses")
          ? { thirdPartyAddresses: parseStringArray(body, "thirdPartyAddresses") }
          : {}),
        ...(optionalString(body, "caseId") ? { caseId: optionalString(body, "caseId") } : {}),
        ...(optionalString(body, "customAssetName")
          ? { customAssetName: optionalString(body, "customAssetName") }
          : {}),
        ...(body.payer !== undefined ? { payer: body.payer as StartTxParams["payer"] } : {}),
      };

      const { result, caseId } = await service.buildStart(params);
      res.status(200).json(serializeBuildTxResult(result, caseId));
    }),
  );

  router.post(
    "/task",
    asyncHandler(async (req, res) => {
      const body = assertRecord(req.body);
      const utxoRef = parseUtxoRefField(body.utxoRef);
      const caseId = optionalString(body, "caseId");
      const sttUnit = optionalString(body, "sttUnit");
      const sellerAddress = optionalString(body, "sellerAddress");

      const input: ServiceTaskInput = {
        workflow: parseWorkflow(body.workflow),
        artifactCid: requireString(body, "artifactCid"),
        ...(body.utxo !== undefined ? { utxo: body.utxo as ServiceTaskInput["utxo"] } : {}),
        ...(utxoRef !== undefined ? { utxoRef } : {}),
        ...(sttUnit ? { sttUnit } : {}),
        ...(caseId ? { caseId } : {}),
        ...(sellerAddress ? { sellerAddress } : {}),
        ...(body.payer !== undefined ? { payer: body.payer as ServiceTaskInput["payer"] } : {}),
      };

      const result = await service.buildTask(input);
      res.status(200).json(serializeBuildTxResult(result, caseId));
    }),
  );

  const parseTerminateInput = (body: Record<string, unknown>): ServiceTerminateInput => {
    const utxoRef = parseUtxoRefField(body.utxoRef);
    const caseId = optionalString(body, "caseId");
    const sttUnit = optionalString(body, "sttUnit");
    const sellerAddress = optionalString(body, "sellerAddress");

    return {
      ...(body.utxo !== undefined ? { utxo: body.utxo as ServiceTerminateInput["utxo"] } : {}),
      ...(utxoRef !== undefined ? { utxoRef } : {}),
      ...(sttUnit ? { sttUnit } : {}),
      ...(caseId ? { caseId } : {}),
      ...(sellerAddress ? { sellerAddress } : {}),
      ...(body.payer !== undefined ? { payer: body.payer as ServiceTerminateInput["payer"] } : {}),
    };
  };

  router.post(
    "/compensate",
    asyncHandler(async (req, res) => {
      const body = assertRecord(req.body);
      const input = parseTerminateInput(body);
      const result = await service.buildCompensate(input);
      res.status(200).json(serializeBuildTxResult(result, input.caseId));
    }),
  );

  router.post(
    "/uncompensate",
    asyncHandler(async (req, res) => {
      const body = assertRecord(req.body);
      const input = parseTerminateInput(body);
      const result = await service.buildUncompensate(input);
      res.status(200).json(serializeBuildTxResult(result, input.caseId));
    }),
  );

  router.post(
    "/init-refund",
    asyncHandler(async (req, res) => {
      const body = assertRecord(req.body);
      const input = parseTerminateInput(body);
      const result = await service.buildInitRefund(input);
      res.status(200).json(serializeBuildTxResult(result, input.caseId));
    }),
  );

  router.post(
    "/submit",
    asyncHandler(async (req, res) => {
      const body = assertRecord(req.body);
      const signedTxHex = optionalString(body, "signedTxHex");
      const unsignedTxHex = optionalString(body, "unsignedTxHex");
      const partialSignedTxs = parseStringArray(body, "partialSignedTxs");
      const caseId = optionalString(body, "caseId");
      const sttUnit = optionalString(body, "sttUnit");

      const input: SubmitTxInput = {
        ...(signedTxHex ? { signedTxHex } : {}),
        ...(unsignedTxHex ? { unsignedTxHex } : {}),
        ...(partialSignedTxs ? { partialSignedTxs } : {}),
        ...(caseId ? { caseId } : {}),
        ...(sttUnit ? { sttUnit } : {}),
      };

      const output = await service.submitTransaction(input);
      res.status(200).json(output);
    }),
  );

  return router;
}
