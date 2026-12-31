import type { AcceptedLine } from '../api/orderingContracts.ts'
import { strings } from './strings.ts'

export function MoveLineDetails({ line }: { line: AcceptedLine }) {
  return <>
    <p>{line.fulfillmentType === 'DineIn' ? strings.dineIn : strings.takeaway}</p>
    {line.options.map((option, index) => <p key={index}>+ {option.displayName} ×{option.quantityPerItem} ต่อหน่วย</p>)}
    {line.comment && <p>หมายเหตุ: {line.comment}</p>}
  </>
}
