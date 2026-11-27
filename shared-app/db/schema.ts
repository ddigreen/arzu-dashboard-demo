import { sqliteTable, text, integer, uniqueIndex, index } from 'drizzle-orm/sqlite-core';

export const workspace = sqliteTable('workspace', {
  id: text('id').primaryKey(), revision: integer('revision').notNull().default(0),
  lastMutation: text('last_mutation').notNull(), settingsPayload: text('settings_payload').notNull(),
  createdAt: text('created_at').notNull(),
});
export const users = sqliteTable('users', {
  id: text('id').primaryKey(), payload: text('payload').notNull(), login: text('login'),
  salt: text('salt'), hash: text('hash'), iterations: integer('iterations'),
  authVersion: integer('auth_version').notNull().default(1),
}, (t) => [uniqueIndex('users_login_unique').on(t.login)]);
export const reports = sqliteTable('reports', {
  id: text('id').primaryKey(), date: text('date').notNull(), dept: text('dept').notNull(),
  authorId: text('author_id').notNull(), status: text('status').notNull(), payload: text('payload').notNull(),
}, (t) => [uniqueIndex('reports_daily_slot').on(t.date, t.dept), index('reports_author').on(t.authorId)]);
export const catalogItems = sqliteTable('catalog_items', {
  id: text('id').primaryKey(),
  payload: text('payload').notNull(),
});
export const events = sqliteTable('events', {
  id: text('id').primaryKey(), actorId: text('actor_id'), reportId: text('report_id'),
  type: text('type').notNull(), payload: text('payload').notNull(),
});
export const sessions = sqliteTable('sessions', {
  tokenHash: text('token_hash').primaryKey(), userId: text('user_id').notNull(),
  authVersion: integer('auth_version').notNull(), expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('sessions_user').on(t.userId)]);
export const loginAttempts = sqliteTable('login_attempts', {
  key: text('key').primaryKey(), windowStart: integer('window_start').notNull(), count: integer('count').notNull(),
});
export const files = sqliteTable('files', {
  id: text('id').primaryKey(), ownerId: text('owner_id').notNull(), reportId: text('report_id'),
  objectKey: text('object_key').notNull(), name: text('name').notNull(), size: integer('size').notNull(),
  type: text('type').notNull(), createdAt: integer('created_at').notNull(),
}, (t) => [index('files_owner').on(t.ownerId), index('files_report').on(t.reportId)]);
