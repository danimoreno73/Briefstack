import { useState } from 'preact/hooks';
import { useApp, useLoad, useSend } from './hooks.js';
import { ErrorNote, LoadState } from './kit.js';
import type { WorkersUi } from './types.js';
import { formatWhen } from './format.js';

/**
 * Free workers (phase 13, M1): the Settings card with each worker's limits
 * and use today, read-only (they are config.json's, written by hand), and a
 * project's free-workers switch, off by default. No key reaches the page.
 */
export function WorkersCard() {
  const { t, lang } = useApp();
  const loaded = useLoad<WorkersUi>('/api/workers');
  return (
    <LoadState loaded={loaded}>
      {(data) => (
        <section class="card card-roomy settings" aria-labelledby="workers-title" data-testid="workers-card">
          <h2 class="t-2" id="workers-title">
            {t.workersTitle}
          </h2>
          <p class="help">{t.workersIntro}</p>
          <p class="t-small muted" data-testid="workers-day">
            {t.workersDay(data.day)}
          </p>
          <ul class="stack-2">
            {data.providers.map((worker) => (
              <li key={worker.name} class="device-row" data-testid="worker">
                <div>
                  <p class="t-body">
                    <strong>{worker.name}</strong> · <code>{worker.model}</code>
                  </p>
                  <p class="t-small muted" data-testid="worker-limits">
                    {t.workerLimits(worker.maxCards, worker.dailyRequests)}
                  </p>
                  <p class="t-small" data-testid="worker-use">
                    {t.workerUse(worker.usedToday, worker.left)}
                  </p>
                  {/* Phase 13, M4: what a card needs, and until when the worker is exhausted. */}
                  <p class="t-small muted" data-testid="worker-per-card">
                    {t.workerPerCard(worker.perCard, worker.cards)}
                  </p>
                  {worker.exhaustedUntil !== undefined && (
                    <p class="t-small" data-testid="worker-exhausted">
                      {t.workerExhaustedUntil(formatWhen(worker.exhaustedUntil, lang))}
                    </p>
                  )}
                </div>
              </li>
            ))}
            <li class="device-row" data-testid="worker-codex">
              <div>
                <p class="t-body">
                  <strong>{t.workerCodexTitle}</strong> · {t.workerCodexState(data.codex.enabled)}
                </p>
                <p class="t-small muted">{t.workerCodexLimits(data.codex.maxCards, data.codex.dailyRequests)}</p>
                <p class="t-small" data-testid="worker-codex-use">
                  {t.workerCodexUse(data.codex.usedToday, data.codex.dailyRequests === undefined ? undefined : Math.max(0, data.codex.dailyRequests - data.codex.usedToday))}
                </p>
                <p class="t-small" data-testid="worker-codex-unavailable">
                  {t.workerCodexUnavailable}
                </p>
              </div>
            </li>
          </ul>
          <p class="t-small muted">{t.workersCountNote}</p>
        </section>
      )}
    </LoadState>
  );
}

/** A project's free-workers switch (phase 13, M1): off by default, saved in briefstack's home at once. */
export function FreeWorkersSwitch({ slug, onChange }: { slug: string; onChange?(on: boolean): void }) {
  const { t } = useApp();
  const send = useSend();
  const loaded = useLoad<{ on: boolean }>(`/api/projects/${encodeURIComponent(slug)}/free-workers`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  // What the user just chose, shown at once; the server's answer replaces it, a refusal puts the saved value back.
  const [chosen, setChosen] = useState<boolean | undefined>(undefined);
  const toggle = async (on: boolean) => {
    setBusy(true);
    setError(undefined);
    setChosen(on);
    try {
      const saved = await send<{ on: boolean }>('PUT', `/api/projects/${encodeURIComponent(slug)}/free-workers`, { on });
      setChosen(saved.on);
      onChange?.(saved.on);
    } catch (failure) {
      setChosen(undefined);
      setError(failure);
    } finally {
      setBusy(false);
    }
  };
  return (
    <LoadState loaded={loaded}>
      {(data) => {
        const on = chosen ?? data.on;
        return (
        <div class="stack-1" data-testid="free-workers">
          <h3 class="t-3">{t.freeWorkersTitle}</h3>
          <label class="check-line">
            <input type="checkbox" checked={on} disabled={busy} onChange={(event) => void toggle((event.target as HTMLInputElement).checked)} data-testid="free-workers-switch" />{' '}
            {t.freeWorkersSwitch}
          </label>
          <p class="t-small" data-testid="free-workers-state">
            {on ? t.freeWorkersOn : t.freeWorkersOff}
          </p>
          <p class="t-small muted">{t.freeWorkersWhere}</p>
          {error !== undefined && <ErrorNote error={error} />}
        </div>
        );
      }}
    </LoadState>
  );
}
