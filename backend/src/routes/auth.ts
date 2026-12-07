import { Router } from "express";
import { z } from "zod";
import { AuthError, AuthService } from "../services/authService";

const challengeSchema = z.object({
  address: z.string().min(42).max(42),
  chainId: z.number().int().positive(),
});

const verifySchema = z.object({
  address: z.string().min(42).max(42),
  nonce: z.string().min(16).max(128),
  signature: z.string().min(130).max(200),
});

export function createAuthRouter(authService: AuthService): Router {
  const router = Router();

  router.post("/challenge", (req, res, next) => {
    try {
      const parsed = challengeSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AuthError("Invalid challenge request payload", 400);
      }
      const challenge = authService.createChallenge(
        parsed.data.address,
        parsed.data.chainId
      );
      res.status(200).json(challenge);
    } catch (err) {
      next(err);
    }
  });

  router.post("/verify", (req, res, next) => {
    try {
      const parsed = verifySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AuthError("Invalid verification request payload", 400);
      }
      const result = authService.verifyChallenge(
        parsed.data.address,
        parsed.data.nonce,
        parsed.data.signature
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/session", (req, res, next) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        throw new AuthError("Missing Bearer session token", 401);
      }
      const token = authHeader.slice("Bearer ".length).trim();
      const session = authService.verifySessionToken(token);
      res.status(200).json({ authenticated: true, session });
    } catch (err) {
      next(err);
    }
  });

  router.post("/logout", (_req, res) => {
    res.status(200).json({ authenticated: false });
  });

  return router;
}
