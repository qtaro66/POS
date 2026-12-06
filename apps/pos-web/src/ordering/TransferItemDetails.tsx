import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { TransferHistoryEntry } from '../api/transferItemsHistoryContracts.ts'

type Client = Pick<ReturnType<typeof createOrderingClient>, 'transferItemDetails'>
const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function TransferItemDetails({ client, entry }: { client: Client; entry: TransferHistoryEntry }) {
  type Result = Awaited<ReturnType<Client['transferItemDetails']>>
  const [view, setView] = useState<{ owner: Client; parent: TransferHistoryEntry; loading: boolean; result?: Result; failed?: boolean }>()
  const generation = useRef(0), pending = useRef<AbortController | null>(null)
  useEffect(() => () => { generation.current++; pending.current?.abort() }, [client, entry])
  const current = view?.owner === client && view.parent === entry ? view : undefined
  async function read() {
    pending.current?.abort(); const controller = new AbortController(), epoch = ++generation.current; pending.current = controller
    setView({ owner: client, parent: entry, loading: true })
    try {
      const result = await client.transferItemDetails(entry, controller.signal)
      if (!controller.signal.aborted && epoch === generation.current) setView({ owner: client, parent: entry, loading: false, result })
    } catch { if (!controller.signal.aborted && epoch === generation.current) setView({ owner: client, parent: entry, loading: false, failed: true }) }
  }
  const details = current?.result?.kind === 'ok' ? current.result.value : undefined
  return <section aria-label="รายละเอียดรายการที่ย้าย">
    <button disabled={current?.loading} onClick={() => { void read() }}>ตรวจรายละเอียดรายการที่ย้าย</button>
    {current?.loading && <p role="status">กำลังอ่านรายละเอียดรายการที่ย้าย…</p>}
    {current?.failed && <p role="alert">อ่านรายละเอียดรายการที่ย้ายไม่ได้ กรุณาตรวจอีกครั้ง</p>}
    {current?.result?.kind === 'notFound' && <p>ไม่พบรายละเอียดสำหรับพนักงานและเครื่องนี้</p>}
    {details && <><p>ข้อมูลที่บันทึกก่อนย้ายครั้งนี้ ราคาและตัวเลือกไม่อ้างอิงเมนูปัจจุบัน</p>
      <ol>{details.lines.map(line => <li key={line.allocation.sourceOrderLineId}>
        <h5>{line.allocation.displayName}</h5><p>ราคาสินค้าต่อหน่วยก่อนรวมตัวเลือก: {money(line.unitPrice)} บาท</p>
        <p>{line.fulfillmentType === 'DineIn' ? 'ทานที่ร้าน' : 'กลับบ้าน'} · ย้าย {line.allocation.movedQuantity} · เหลือ {line.allocation.remainingQuantity}</p>
        <p>หมายเหตุที่บันทึก: {line.comment ?? 'ไม่มี'}</p>
        {line.options.length === 0 ? <p>ไม่มีตัวเลือกที่คิดราคาเพิ่ม</p> : <ul>{line.options.map((option, index) => <li key={index}>{option.displayName}: {option.quantityPerItem} ต่อสินค้า · ราคาตัวเลือกต่อหน่วย {money(option.unitPrice)} บาท</li>)}</ul>}
        {line.discountKind === null ? <p>ไม่มีคำขอส่วนลดรายการก่อนย้ายครั้งนี้</p> : <>
          <p>ชนิดส่วนลด: {line.discountKind === 'Percentage' ? 'ร้อยละ' : 'จำนวนเงิน'}</p>
          <p>คำขอส่วนลดของส่วนต้นทางก่อนย้ายครั้งนี้: {line.allocation.originalDiscountRequested} {line.discountKind === 'Percentage' ? '%' : 'บาท'}</p>
          <p>คำขอส่วนลดที่อยู่กับส่วนที่ย้าย: {line.allocation.movedDiscountAllocation} {line.discountKind === 'Percentage' ? '%' : 'บาท'}</p>
          <p>คำขอส่วนลดที่เหลือ: {line.allocation.remainingDiscountAllocation ?? 'ไม่มีส่วนที่เหลือ'}{line.allocation.remainingDiscountAllocation === null ? '' : line.discountKind === 'Percentage' ? ' %' : ' บาท'}</p>
          <p>เป็นคำขอส่วนลดของส่วนรายการก่อนย้ายครั้งนี้ อาจเป็นส่วนที่แบ่งมาจากการย้ายก่อนหน้า ไม่ใช่ส่วนลดที่ใช้จริงของทั้งบิล</p>
        </>}
      </li>)}</ol>
      <p>รายละเอียดนี้อ่านประวัติเท่านั้น ไม่เปลี่ยนยอดปัจจุบัน ไม่ส่งรายการหรือพิมพ์ซ้ำ</p></>}
  </section>
}
