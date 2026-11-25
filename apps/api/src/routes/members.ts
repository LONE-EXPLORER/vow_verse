import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  InviteMemberInput,
  UpdateMemberRoleInput,
} from "@vowverse/contracts";
import type { ApiConfig } from "../config";
import { createRequireAuth } from "../plugins/auth";
import {
  LastOwnerError,
  type AuthRepository,
  type MemberRepository,
} from "../repositories/types";

const UserIdParam = z.object({
  userId: z.string().uuid(),
});

export interface MemberRoutesDeps {
  authRepo: AuthRepository;
  memberRepo: MemberRepository;
  config: ApiConfig;
}

function validationIssues(issues: { path: PropertyKey[]; message: string }[]) {
  return {
    error: "validation_error",
    issues: issues.map((i) => ({
      path: i.path.map(String).join("."),
      message: i.message,
    })),
  };
}

export function registerMemberRoutes(
  app: FastifyInstance,
  deps: MemberRoutesDeps,
): void {
  const { authRepo, memberRepo, config } = deps;
  const requireAuth = createRequireAuth(authRepo, config);

  app.get(
    "/v1/members",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      const members = await memberRepo.listMembers(auth.tenantId);
      return reply.code(200).send({ members });
    },
  );

  app.post(
    "/v1/members/invite",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role !== "owner") {
        return reply.code(403).send({ error: "forbidden" });
      }

      const parsed = InviteMemberInput.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send(validationIssues(parsed.error.issues));
      }

      const member = await memberRepo.inviteMember(auth.tenantId, parsed.data);
      return reply.code(201).send({ member });
    },
  );

  app.patch(
    "/v1/members/:userId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role !== "owner") {
        return reply.code(403).send({ error: "forbidden" });
      }

      const params = UserIdParam.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "invalid_user_id" });
      }

      const parsed = UpdateMemberRoleInput.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send(validationIssues(parsed.error.issues));
      }

      try {
        const member = await memberRepo.updateMemberRole(
          auth.tenantId,
          params.data.userId,
          parsed.data.role,
        );
        if (!member) {
          return reply.code(404).send({ error: "not_found" });
        }
        return reply.code(200).send({ member });
      } catch (err) {
        if (err instanceof LastOwnerError) {
          return reply.code(400).send({ error: "cannot_demote_last_owner" });
        }
        throw err;
      }
    },
  );

  app.delete(
    "/v1/members/:userId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role !== "owner") {
        return reply.code(403).send({ error: "forbidden" });
      }

      const params = UserIdParam.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "invalid_user_id" });
      }

      try {
        const removed = await memberRepo.removeMember(
          auth.tenantId,
          params.data.userId,
        );
        if (!removed) {
          return reply.code(404).send({ error: "not_found" });
        }
        return reply.code(204).send();
      } catch (err) {
        if (err instanceof LastOwnerError) {
          return reply.code(400).send({ error: "cannot_remove_last_owner" });
        }
        throw err;
      }
    },
  );
}
