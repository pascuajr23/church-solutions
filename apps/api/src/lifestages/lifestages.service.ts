import { Inject, Injectable } from '@nestjs/common';
import type { LifeStage } from '@church/api-contract';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { imageType } from '../lib/image.js';
import type { Ctx } from '../lib/route.js';

/** The life stage and logo an event shows, as JSON. `e` is the event. */
export const LIFE_STAGE = `(SELECT json_build_object('id', l.id, 'name', l.name, 'logoVersion', extract(epoch FROM l.logo_updated_at)::text)
  FROM life_stages l WHERE l.id = e.life_stage_id) AS life_stage`;

/** The first life stage of a ministry the person heads at that place, for their new events. */
export async function ownLifeStage(q: Query, attendeeId: string, branchId: string) {
  const [row] = await q<{ id: string }>(
    `SELECT m.life_stage_id AS id FROM ministry_members h JOIN ministries m ON m.id = h.ministry_id
     JOIN life_stages l ON l.id = m.life_stage_id
     WHERE h.attendee_id = $1 AND h.is_head
       AND m.branch_id IN (SELECT ancestor_id FROM branch_tree WHERE descendant_id = $2)
     ORDER BY l.position LIMIT 1`,
    [attendeeId, branchId],
  );
  return row?.id ?? null;
}

@Injectable()
export class LifeStagesService {
  constructor(@Inject(Db) private readonly db: Db) {}

  list(ctx: Ctx): Promise<LifeStage[]> {
    return this.db.query<LifeStage>(
      `SELECT l.id, l.name, extract(epoch FROM l.logo_updated_at)::text AS logo_version,
         EXISTS (SELECT 1 FROM ministry_members h JOIN ministries m ON m.id = h.ministry_id
                 WHERE m.life_stage_id = l.id AND h.is_head AND h.attendee_id = $1) AS mine,
         (SELECT count(*)::int FROM ministries WHERE life_stage_id = l.id)
           + (SELECT count(*)::int FROM events WHERE life_stage_id = l.id) AS used
       FROM life_stages l ORDER BY l.position, lower(l.name)`,
      [ctx.actor.attendeeId],
    );
  }

  create(ctx: Ctx, name: string) {
    return this.db.tx(async (q) => {
      const id = uuidv7();
      await q(
        'INSERT INTO life_stages (id, name, position) SELECT $1, $2, COALESCE(max(position), 0) + 1 FROM life_stages',
        [id, name],
      );
      await audit(q, ctx, 'life_stage.created', 'life_stage', id, { after: { name } });
      return { id };
    });
  }

  rename(ctx: Ctx, id: string, name: string) {
    return this.db.tx(async (q) => {
      const [row] = await q<{ name: string }>('SELECT name FROM life_stages WHERE id = $1 FOR UPDATE', [id]);
      if (!row) throw new AppError('NOT_FOUND');
      await q('UPDATE life_stages SET name = $2 WHERE id = $1', [id, name]);
      await audit(q, ctx, 'life_stage.renamed', 'life_stage', id, { before: row, after: { name } });
    });
  }

  remove(ctx: Ctx, id: string) {
    return this.db.tx(async (q) => {
      const rows = await q('DELETE FROM life_stages WHERE id = $1 RETURNING id', [id]);
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'life_stage.removed', 'life_stage', id);
    });
  }

  async logo(id: string) {
    const [row] = await this.db.query<{ logo: Buffer; logoType: string }>(
      'SELECT logo, logo_type FROM life_stages WHERE id = $1 AND logo IS NOT NULL',
      [id],
    );
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  setLogo(ctx: Ctx, id: string, base64: string | null) {
    const image = base64 ? Buffer.from(base64, 'base64') : null;
    // Told from the first bytes of the file, never from what the browser claims.
    const type = image && imageType(image);
    if (image && !type)
      throw new AppError('VALIDATION_FAILED', { title: 'Choose a JPEG, PNG or WebP picture.' });
    return this.db.tx(async (q) => {
      const rows = await q(
        `UPDATE life_stages SET logo = $2, logo_type = $3, logo_updated_at = CASE WHEN $2::bytea IS NULL THEN NULL ELSE now() END
         WHERE id = $1 RETURNING id`,
        [id, image, type],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, image ? 'life_stage.logo_changed' : 'life_stage.logo_removed', 'life_stage', id);
    });
  }
}
