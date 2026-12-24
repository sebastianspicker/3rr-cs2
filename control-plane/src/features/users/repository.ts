/** SQLite persistence for user accounts, passwords, and their server-access grants. */
import type Database from 'better-sqlite3';
import { selectAccessibleServerSql, selectAccessibleServersSql } from '../server-access/repository';

export interface AccessibleServer {
  id: number;
  serverIP: string;
  serverPort: number;
}

export interface UserListItem {
  id: number;
  username: string;
  is_admin: number;
  /** `exclusive` servers are deleted together with this user. */
  servers: Array<AccessibleServer & { exclusive: boolean }>;
}

export type AccessChange = 'changed' | 'unchanged' | 'user_not_found' | 'last_user';

export interface UserDeletionResult {
  userDeleted: boolean;
  deletedServerIds: number[];
}

function createUserDeletion(db: Database.Database) {
  const selectExclusivelyAccessibleServerIdsStmt = db.prepare(`
  SELECT sa.server_id AS id
    FROM server_access sa
   WHERE sa.user_id = ?
     AND NOT EXISTS (
       SELECT 1
         FROM server_access other
        WHERE other.server_id = sa.server_id
          AND other.user_id <> sa.user_id
     )
   ORDER BY sa.server_id
`);
  const deleteUserStmt = db.prepare(`DELETE FROM users WHERE id = ?`);
  const deleteOrphanServerStmt = db.prepare(`
  DELETE FROM servers
   WHERE id = ?
     AND NOT EXISTS (SELECT 1 FROM server_access WHERE server_id = ?)
`);

  const deleteUserAndExclusiveServersTransaction = db.transaction(
    (userId: number): UserDeletionResult => {
      const exclusiveServers = selectExclusivelyAccessibleServerIdsStmt.all(userId) as Array<{
        id: number;
      }>;
      const userResult = deleteUserStmt.run(userId);
      if (userResult.changes === 0) {
        return { userDeleted: false, deletedServerIds: [] };
      }

      const deletedServerIds: number[] = [];
      for (const { id } of exclusiveServers) {
        const serverResult = deleteOrphanServerStmt.run(id, id);
        if (serverResult.changes > 0) deletedServerIds.push(id);
      }
      return { userDeleted: true, deletedServerIds };
    }
  );

  function deleteUserAndExclusiveServers(userId: number): UserDeletionResult {
    return deleteUserAndExclusiveServersTransaction(userId);
  }

  return { deleteUserAndExclusiveServers };
}

export function createUsersRepository(db: Database.Database) {
  const selectAccessibleServersStmt = db.prepare(
    selectAccessibleServersSql('s.id, s.serverIP, s.serverPort', true)
  );
  const selectAccessibleServerStmt = db.prepare(selectAccessibleServerSql('s.id'));
  const insertUserStmt = db.prepare(
    `INSERT INTO users (username, password, is_admin) VALUES (?, ?, 0)`
  );
  const insertServerAccessStmt = db.prepare(
    `INSERT OR IGNORE INTO server_access (user_id, server_id) VALUES (?, ?)`
  );
  const updatePasswordStmt = db.prepare(
    `UPDATE users SET password = @password WHERE id = @userId AND password = ifnull(@previous, password)`
  );
  const selectUserIdByUsernameStmt = db.prepare(`SELECT id FROM users WHERE username = ?`);
  const listUsersStmt = db.prepare(`SELECT id, username, is_admin FROM users ORDER BY id`);
  const listGrantsStmt = db.prepare(`
  SELECT sa.user_id, s.id, s.serverIP, s.serverPort,
         (SELECT COUNT(*) FROM server_access other WHERE other.server_id = s.id) AS users
    FROM server_access sa
    JOIN servers s ON s.id = sa.server_id
   ORDER BY s.id
`);
  const deleteServerAccessStmt = db.prepare(
    `DELETE FROM server_access WHERE user_id = ? AND server_id = ?`
  );
  const countServerUsersStmt = db
    .prepare(`SELECT COUNT(*) FROM server_access WHERE server_id = ?`)
    .pluck();
  const selectUserStmt = db.prepare(`SELECT 1 FROM users WHERE id = ?`);
  const updateRoleStmt = db.prepare(`UPDATE users SET is_admin = ? WHERE id = ?`);

  function getAccessibleServers(userId: number | undefined): AccessibleServer[] {
    return selectAccessibleServersStmt.all(userId) as AccessibleServer[];
  }

  /** With `previous`, only if that is still the stored hash. */
  function updateUserPassword(userId: number, password: string, previous?: string): boolean {
    return updatePasswordStmt.run({ userId, password, previous: previous ?? null }).changes > 0;
  }

  function setUserRole(userId: number, isAdmin: boolean): boolean {
    return updateRoleStmt.run(isAdmin ? 1 : 0, userId).changes > 0;
  }

  const setServerAccess = db.transaction(
    (userId: number, serverId: number, granted: boolean): AccessChange => {
      if (!selectUserStmt.get(userId)) return 'user_not_found';
      if (granted) {
        return insertServerAccessStmt.run(userId, serverId).changes > 0 ? 'changed' : 'unchanged';
      }
      if (deleteServerAccessStmt.run(userId, serverId).changes === 0) return 'unchanged';
      if (countServerUsersStmt.get(serverId) !== 0) return 'changed';
      // A server without users could not be reached or removed in the panel any more.
      insertServerAccessStmt.run(userId, serverId);
      return 'last_user';
    }
  );

  function userNameExists(username: string): boolean {
    return Boolean(selectUserIdByUsernameStmt.get(username));
  }

  /** Administrators hand out only servers they can use themselves. */
  function canGrantServer(serverId: number, administratorId: number | undefined): boolean {
    return Boolean(selectAccessibleServerStmt.get(serverId, administratorId));
  }

  function createUser(username: string, password: string, serverId: number | undefined): number {
    return db.transaction(() => {
      const info = insertUserStmt.run(username, password);
      const userId = Number(info.lastInsertRowid);
      if (serverId) {
        insertServerAccessStmt.run(userId, serverId);
      }
      return userId;
    })();
  }

  function listUsers(): UserListItem[] {
    const users = listUsersStmt.all() as Array<Omit<UserListItem, 'servers'>>;
    const grants = listGrantsStmt.all() as Array<
      AccessibleServer & { user_id: number; users: number }
    >;
    return users.map((user) => ({
      ...user,
      servers: grants
        .filter((grant) => grant.user_id === user.id)
        .map(({ id, serverIP, serverPort, users: count }) => ({
          id,
          serverIP,
          serverPort,
          exclusive: count === 1,
        })),
    }));
  }

  return {
    getAccessibleServers,
    updateUserPassword,
    userNameExists,
    canGrantServer,
    createUser,
    ...createUserDeletion(db),
    listUsers,
    setServerAccess,
    setUserRole,
  };
}

export type UsersRepository = ReturnType<typeof createUsersRepository>;
