export function PickOpinion({ pending, reason }: { pending: boolean; reason: string | null }) {
  return (
    <div className="tile-reason">
      <span className="tile-reason-label">我的看法</span>
      <div className="tile-reason-body" role="status" aria-live="polite" aria-atomic="true">
        {pending ? (
          <>
            <span className="visually-hidden">正在寫推薦理由…</span>
            <div className="reason-skeleton" aria-hidden="true"><i /><i /><i /></div>
          </>
        ) : (
          <p className="reason-answer">{reason ?? '目前無法產生推薦理由。'}</p>
        )}
      </div>
      <p className="tile-reason-hint">AI 寫的,不一定準</p>
    </div>
  );
}
