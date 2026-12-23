import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth } from '@/lib/api-helpers';
import {
  enqueueLocalJobs,
  getLocalAutomationSettings,
  sbEnqueueJobs,
  sbGetAutomationSettings,
} from '@/lib/automation/queue';
import { parseLinkedInOrGenericCsv } from '@/lib/csv-import';
import { classifyContactById, importContactsFromCsv } from '@/lib/db/service';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/db/supabase-config';
import { sbClassifyContact, sbImportContactsCsv } from '@/lib/db/supabase-service';
import { checkRateLimit } from '@/lib/rate-limit';
import { newId } from '@/lib/utils';

const importSchema = z.object({
  csv_text: z.string().min(5).max(5_000_000),
  source: z.enum(['linkedin_export', 'csv_upload']).default('linkedin_export'),
  duplicate_strategy: z.enum(['skip', 'flag', 'update_missing']).default('skip'),
  preview_only: z.boolean().default(false),
  auto_classify: z.boolean().default(false),
  enqueue_background: z.boolean().default(true),
});

export async function POST(req: NextRequest) {
  return withAuth(async (session) => {
    const rl = checkRateLimit(`import:${session.userId}`, 15, 60_000);
    if (!rl.allowed) return NextResponse.json({ error: `Import rate limit reached. Retry in ${rl.retryAfterSeconds}s.` }, { status: 429 });

    const body = importSchema.parse(await req.json());
    if (body.preview_only) {
      const parsed = parseLinkedInOrGenericCsv(body.csv_text, body.source);
      return NextResponse.json({
        preview: true,
        detected_format: parsed.detectedFormat,
        headers: parsed.headers,
        total_rows: parsed.contacts.length,
        invalid_count: parsed.invalidRecords.length,
        invalid_records: parsed.invalidRecords.slice(0, 15),
        review_count: parsed.contacts.filter((c) => c.review_flags.length > 0).length,
        skipped_rows: parsed.skippedRows,
        warnings: parsed.warnings,
        sample: parsed.contacts.slice(0, 8),
      });
    }

    const useSupabase = isSupabaseConfigured();
    const supabase = useSupabase ? await createSupabaseServerClient() : null;
    const summary = useSupabase && supabase
      ? await sbImportContactsCsv(supabase, session.userId, body.csv_text, { source: body.source, duplicateStrategy: body.duplicate_strategy })
      : importContactsFromCsv(session.userId, body.csv_text, { source: body.source, duplicateStrategy: body.duplicate_strategy });

    // Enqueue durable background analysis jobs (never run 100s of AI calls synchronously in one HTTP request)
    let enqueuedJobs = 0;
    let skippedJobs = 0;
    let batchId: string | null = null;
    let queueMigrationRequired = false;

    if (summary.created_ids.length > 0 && body.enqueue_background) {
      batchId = `import-${newId().slice(0, 8)}`;
      const jobs = summary.created_ids.map((id) => ({
        contact_id: id,
        job_type: 'analyze_contact' as const,
        priority: 60,
        batch_id: batchId,
        version_tag: 'v2',
      }));
      if (useSupabase && supabase) {
        const { settings } = await sbGetAutomationSettings(supabase, session.userId);
        if (settings.auto_analyze_on_import) {
          const eq = await sbEnqueueJobs(supabase, session.userId, jobs);
          enqueuedJobs = eq.enqueued;
          skippedJobs = eq.skipped_existing;
          queueMigrationRequired = eq.migrationRequired;
        }
      } else {
        const settings = getLocalAutomationSettings(session.userId);
        if (settings.auto_analyze_on_import) {
          const eq = enqueueLocalJobs(session.userId, jobs);
          enqueuedJobs = eq.enqueued;
          skippedJobs = eq.skipped_existing;
        }
      }
    }

    // Legacy optional sync classify (capped strictly at 5 if explicitly requested)
    let autoClassified = 0;
    if (body.auto_classify && !body.enqueue_background && summary.created_ids.length > 0) {
      for (const id of summary.created_ids.slice(0, 5)) {
        if (useSupabase && supabase) await sbClassifyContact(supabase, session.userId, id);
        else await classifyContactById(session.userId, id);
        autoClassified += 1;
      }
    }

    return NextResponse.json({
      ...summary,
      batch_id: batchId,
      enqueued_jobs: enqueuedJobs,
      skipped_duplicate_jobs: skippedJobs,
      queue_migration_required: queueMigrationRequired,
      auto_classified: autoClassified,
      unclassified_remaining: Math.max(0, summary.created_ids.length - autoClassified),
    });
  }, req);
}
