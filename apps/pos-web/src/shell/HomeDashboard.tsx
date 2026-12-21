import { HomeOperationalTotals } from './HomeOperationalTotals.tsx'
import type { PrintAttentionTarget } from './printAttentionTarget.ts'
import { HomeStoreOverview } from './HomeStoreOverview.tsx'
import { CurrentOperator } from './CurrentOperator.tsx'
import { HomePaymentAttention } from './HomePaymentAttention.tsx'
import type { HomePaymentTarget } from './homePaymentAttention.ts'
import { HomeCashSummary } from './HomeCashSummary.tsx'
import { HomeFloorPlan } from './RegisteredFloorPlan.tsx'
import type { FloorPlanStatus } from '../api/floorPlanContracts.ts'
import type { OrderingReadState } from '../ordering/readController.ts'
import { sessionLabels } from '../ordering/strings.ts'
import './DataFreshnessPanel.css'
import { BranchReadinessPanel } from './BranchReadinessPanel.tsx'
import { HomePrintAttention } from './HomePrintAttention.tsx'
import { HomeCancellationQueue } from './HomeCancellationQueue.tsx'
import { HomeSoldOut } from './HomeSoldOut.tsx'
import { HomeCloudStatus } from './HomeCloudStatus.tsx'
import type { FreshnessState } from './dataFreshness.ts'
import type { SystemFocusTarget } from './PcPosShell.tsx'
import type { OrderingReadClient } from '../ordering/readController.ts'

export function HomeDashboard({ state, onRefresh, openTables, openSystem, openStore, openPayment, client, freshness, canAdjust, preview = false, onLock, openCancellation, cancellationChanged, openPrint }: {
  state: OrderingReadState; onRefresh: () => void; openTables: (status?: FloorPlanStatus) => void; openSystem: (target?: SystemFocusTarget) => void; openStore?: () => void; openPayment?: (target: HomePaymentTarget) => void; client: OrderingReadClient; freshness: FreshnessState; canAdjust: boolean; preview?: boolean; onLock?: () => void; openCancellation?: (sessionId: string) => void; cancellationChanged?: () => void; openPrint?: (target?: PrintAttentionTarget) => void
}) {
  const ready = state.tablesPhase === 'ready'
  const loading = state.tablesPhase === 'idle' || state.tablesPhase === 'loading'
  return <section className="system-status panel" aria-labelledby="home-dashboard-title">
    <header><div><p className="eyebrow">PC POS</p><h2 id="home-dashboard-title">หน้าหลัก</h2></div>
      <button className="refresh-button" onClick={onRefresh} disabled={loading}>อ่านสรุปหน้าหลักใหม่</button></header>
    <CurrentOperator client={client} preview={preview} />
    {client.floorPlan ? <HomeFloorPlan read={client.floorPlan} observation={state.tables} openTables={openTables} /> : <><h3>สรุปโต๊ะ</h3>
    <p role="status">{ready ? 'จากรายการโต๊ะที่เปิดอยู่ล่าสุด' : loading ? 'กำลังอ่านรายการโต๊ะ' : 'อ่านรายการโต๊ะไม่ได้'}</p>
    <dl className="system-readings">
      <div><dt>โต๊ะว่าง</dt><dd>ยังไม่มีข้อมูลผังโต๊ะ</dd></div>
      {(['Ordering', 'PaymentPending', 'PaymentInProgress', 'PartiallyPaid'] as const).map(status => <div key={status}>
        <dt>{sessionLabels[status]}</dt><dd>{ready ? state.tables.filter(table => table.status === status).length : 'ยังไม่ทราบ'}</dd>
        {ready && <button className="refresh-button" onClick={() => openTables(status)}>ดูโต๊ะ{sessionLabels[status]}</button>}
      </div>)}
    </dl></>}
    {client.storeLifecycleWorkspace && <HomeStoreOverview read={client.storeLifecycleWorkspace} branchId={client.scope?.branchId ?? ''} observation={state.tables} openStore={openStore} />}
    {client.homeCashSummary && <HomeCashSummary read={client.homeCashSummary} branchId={client.scope?.branchId ?? ''} observation={state.tables} />}
    {client.homeOperationalTotals && <HomeOperationalTotals read={client.homeOperationalTotals} branchId={client.scope?.branchId ?? ''} observation={state.tables} />}
    <button className="refresh-button" onClick={() => openTables()}>เปิดรายการโต๊ะ</button>
    <HomePaymentAttention key={JSON.stringify(client.scope)} state={state} refresh={onRefresh} open={openPayment} />
    {client.cancellationQueue && <HomeCancellationQueue read={client.cancellationQueue} queueInspection={client.queueCancellationInspection} recordProduction={client.recordCancellationProduction} rejectCancellation={client.rejectCancellation} confirmCancellation={client.confirmCancellation} onLock={onLock} openSession={openCancellation} onChanged={cancellationChanged} />}
    <HomeSoldOut read={client.soldOut} adjust={canAdjust ? client.adjustSoldOut : undefined} onLock={onLock} observation={state.tables} />
    <BranchReadinessPanel read={client.branchReadiness} observation={state.tables} />
    <HomeCloudStatus observation={state.tables} port={client} freshness={freshness} refreshPermissions={canAdjust ? client.refreshEmployeePermissions : undefined} openDetails={() => openSystem('cloud-outbox-title')} />
    <HomePrintAttention observation={state.tables} port={client} openDetails={openPrint ?? (() => openSystem('print-attention-title'))} />
    <button className="refresh-button" onClick={() => openSystem()}>เปิดสถานะระบบ</button>
  </section>
}
