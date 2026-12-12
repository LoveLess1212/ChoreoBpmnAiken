import { type NextFunction, type Request, type Response, Router } from "express";
import type { EnactmentService } from "../../service/enactmentService.js";

function asyncHandler(
  fn: (req: Request, res: Response) => Promise<void>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    void fn(req, res).catch(next);
  };
}

export function createCaseRouter(service: EnactmentService): Router {
  const router = Router();

  router.get(
    "/",
    asyncHandler(async (_req, res) => {
      const cases = await service.listCases();
      res.status(200).json({ cases });
    }),
  );

  router.get(
    "/:idOrStt",
    asyncHandler(async (req, res) => {
      const rawParam = req.params.idOrStt;
      const idOrStt = Array.isArray(rawParam) ? (rawParam[0] ?? "") : (rawParam ?? "");
      const inspection = await service.getCase(decodeURIComponent(idOrStt));
      res.status(200).json(inspection);
    }),
  );

  return router;
}
