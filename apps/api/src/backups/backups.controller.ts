import { open, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Body, Controller, Inject, StreamableFile } from '@nestjs/common';
import type { BackupDrill, BackupFile, Parsed, RecentError } from '@church/api-contract';
import { AuthService } from '../auth/auth.service.js';
import { audit } from '../lib/audit.js';
import { CONFIG, type Config } from '../lib/config.js';
import { Db } from '../lib/db.js';
import { AppError, keepError, recentErrors } from '../lib/errors.js';
import { rateLimit } from '../lib/rate-limit.js';
import { Context, type Ctx, Route } from '../lib/route.js';

const BACKUP = /^(church|daily)-[\d-]+\.dump$/;

@Controller()
export class BackupsController {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  @Route('backupDrill')
  async drill(): Promise<BackupDrill | null> {
    if (!this.config.backupDir) return null;
    return readFile(join(this.config.backupDir, 'drill.json'), 'utf8')
      .then((text) => JSON.parse(text) as BackupDrill)
      .catch(() => null);
  }

  @Route('listErrors')
  errors(): RecentError[] {
    return recentErrors;
  }

  @Route('reportClientError')
  report(@Context() ctx: Ctx, @Body() body: Parsed<'clientError'>) {
    rateLimit('client-error', ctx.actor.id, 10);
    keepError({
      at: new Date().toISOString(),
      where: 'screen',
      what: body.message,
      page: body.page,
      requestId: null,
      user: ctx.actor.fullName ?? null,
    });
    return {};
  }

  @Route('listBackups')
  async list(): Promise<BackupFile[]> {
    const dir = this.config.backupDir;
    if (!dir) return [];
    const files = await Promise.all(
      (await readdir(dir))
        .filter((name) => BACKUP.test(name))
        .map(async (name) => {
          // An old backup can be removed between reading the folder and looking at the file.
          const file = await stat(join(dir, name)).catch(() => null);
          return file?.isFile() ? [{ name, bytes: file.size, savedAt: file.mtime.toISOString() }] : [];
        }),
    );
    return files.flat().sort((a, b) => b.savedAt.localeCompare(a.savedAt) || b.name.localeCompare(a.name));
  }

  @Route('downloadBackup')
  async download(@Context() ctx: Ctx, @Body() body: Parsed<'downloadBackup'>) {
    await this.auth.confirmPassword(ctx, body.password);
    // Only names from the listing, so nothing typed here can lead to another folder.
    const listed = (await this.list()).find((f) => f.name === body.name);
    if (!listed) throw new AppError('NOT_FOUND');
    const file = await open(join(this.config.backupDir!, listed.name));
    try {
      await audit(this.db.query, ctx, 'backup.downloaded', 'backup', listed.name);
      return new StreamableFile(file.createReadStream(), {
        type: 'application/octet-stream',
        disposition: `attachment; filename="${listed.name}"`,
        length: (await file.stat()).size,
      });
    } catch (e) {
      await file.close();
      throw e;
    }
  }
}
