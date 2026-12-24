/** Registers administrator user creation, access, password, role, deletion, and listing routes. */
import type { RequestHandler, Response, Router } from 'express';
import { z } from 'zod';
import logger from '../../../infrastructure/logging';
import type { UserPersistence } from './persistence';
import { hashPassword, NewPasswordSchema } from '../../auth/passwords';

const UserIdSchema = z.number().int().positive();

const NewUserSchema = z.object({
  username: z.string().trim().min(1).max(255),
  password: NewPasswordSchema,
  serverId: z.number().int().positive().optional(),
});
const DeleteUserSchema = z.object({ userId: UserIdSchema });
const AccessSchema = z.object({
  userId: UserIdSchema,
  serverId: z.number().int().positive(),
  granted: z.boolean(),
});
const ResetPasswordSchema = z.object({ userId: UserIdSchema, newPassword: NewPasswordSchema });
const RoleSchema = z.object({ userId: UserIdSchema, isAdmin: z.boolean() });

function parseBody<T>(schema: z.ZodType<T>, body: unknown, res: Response): T | null {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  res.status(400).json({ error: result.error.issues[0]?.message ?? 'Invalid input' });
  return null;
}

const sqliteErrorCode = (error: unknown): unknown =>
  error instanceof Error && 'code' in error ? error.code : undefined;

function logUserDeletion(userId: number, deletedServerIds: number[], byUserId?: number): void {
  logger.info({ deletedUserId: userId, deletedServerIds, byUserId }, '[users] user deleted');
}

export function registerUserManagementRoutes(
  router: Router,
  isAuthenticated: RequestHandler,
  requireAdmin: RequestHandler,
  {
    canGrantServer,
    cleanupDeletedUserServers,
    createUser,
    deleteUserAndExclusiveServers,
    listUsers,
    setServerAccess,
    setUserRole,
    updateUserPassword,
    userNameExists,
  }: UserPersistence
): void {
  router.post('/api/users/add', isAuthenticated, requireAdmin, async (req, res) => {
    const input = parseBody(NewUserSchema, req.body, res);
    if (!input) return;
    const { username, password, serverId } = input;
    if (userNameExists(username)) {
      return res.status(409).json({ error: 'Username already exists' });
    }
    if (serverId !== undefined && !canGrantServer(serverId, req.session.user?.id)) {
      return res.status(400).json({ error: 'Initial server access is invalid' });
    }

    const hashed = await hashPassword(password);
    if (!hashed) return res.status(500).json({ error: 'Internal server error' });
    try {
      const userId = createUser(username, hashed, serverId);
      logger.info({ username, userId, serverId }, '[users] user added');
    } catch (error) {
      // Hashing takes a moment, in which someone else can take the name or delete the server.
      if (sqliteErrorCode(error) === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(409).json({ error: 'Username already exists' });
      }
      if (sqliteErrorCode(error) === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
        return res.status(400).json({ error: 'Initial server access is invalid' });
      }
      throw error;
    }
    return res.status(201).json({ message: 'User created' });
  });

  router.post('/api/users/access', isAuthenticated, requireAdmin, (req, res) => {
    const input = parseBody(AccessSchema, req.body, res);
    if (!input) return;
    const { userId, serverId, granted } = input;
    if (!canGrantServer(serverId, req.session.user?.id)) {
      return res.status(404).json({ error: 'Server not found' });
    }
    const change = setServerAccess(userId, serverId, granted);
    if (change === 'user_not_found') return res.status(404).json({ error: 'User not found' });
    if (change === 'last_user') {
      return res.status(409).json({
        error: 'This is the last user of the server. Delete the server instead.',
      });
    }
    const byUserId = req.session.user?.id;
    logger.info({ userId, serverId, granted, byUserId }, '[users] server access set');
    return res.status(200).json({ message: granted ? 'Access granted' : 'Access removed' });
  });

  router.post('/api/users/reset-password', isAuthenticated, requireAdmin, async (req, res) => {
    const input = parseBody(ResetPasswordSchema, req.body, res);
    if (!input) return;
    if (input.userId === req.session.user?.id) {
      return res.status(400).json({ error: 'Change your own password in Settings' });
    }
    const hashed = await hashPassword(input.newPassword);
    if (!hashed) return res.status(500).json({ error: 'Internal server error' });
    if (!updateUserPassword(input.userId, hashed)) {
      return res.status(404).json({ error: 'User not found' });
    }
    // The stored hash changed, so every session of that user ends with its next request.
    logger.info({ userId: input.userId, byUserId: req.session.user?.id }, '[users] password reset');
    return res.status(200).json({ message: 'Password set. The user has to sign in again.' });
  });

  router.post('/api/users/role', isAuthenticated, requireAdmin, (req, res) => {
    const input = parseBody(RoleSchema, req.body, res);
    if (!input) return;
    // Nobody can demote themselves, so at least one administrator always remains.
    if (input.userId === req.session.user?.id) {
      return res.status(400).json({ error: 'Cannot change your own role' });
    }
    if (!setUserRole(input.userId, input.isAdmin)) {
      return res.status(404).json({ error: 'User not found' });
    }
    logger.info({ ...input, byUserId: req.session.user?.id }, '[users] role set');
    return res.status(200).json({
      message: input.isAdmin ? 'User is an administrator now' : 'Administrator rights removed',
    });
  });

  router.post('/api/users/delete', isAuthenticated, requireAdmin, async (req, res) => {
    const parseResult = DeleteUserSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ error: 'Invalid user id' });
    }

    const { userId } = parseResult.data;
    if (userId === req.session.user?.id) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }

    let deletion: ReturnType<typeof deleteUserAndExclusiveServers>;
    try {
      deletion = deleteUserAndExclusiveServers(userId);
    } catch (err) {
      logger.error({ err, userId }, '[users] user deletion transaction failed');
      return res.status(500).json({ error: 'Failed to delete user' });
    }

    if (!deletion.userDeleted) {
      return res.status(404).json({ error: 'User not found' });
    }

    logUserDeletion(userId, deletion.deletedServerIds, req.session.user?.id);
    const failedServerIds = await cleanupDeletedUserServers(deletion.deletedServerIds);
    if (failedServerIds.length > 0) {
      logger.error(
        { deletedUserId: userId, failedServerIds },
        '[users] deleted orphan servers but RCON cleanup failed'
      );
      return res.status(500).json({
        error: 'User deleted, but RCON cleanup failed',
        user_deleted: true,
        deleted_server_ids: deletion.deletedServerIds,
        rcon_cleanup: 'failed',
        failed_server_ids: failedServerIds,
      });
    }

    return res.status(200).json({
      message: 'User deleted',
      user_deleted: true,
      deleted_server_ids: deletion.deletedServerIds,
      rcon_cleanup: deletion.deletedServerIds.length > 0 ? 'completed' : 'not_needed',
    });
  });

  router.get('/api/users/list', isAuthenticated, requireAdmin, (_req, res) => {
    return res.status(200).json({ users: listUsers() });
  });
}
