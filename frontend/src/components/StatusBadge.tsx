import { shipmentStatusLabel, statusTone } from '../lib/format';

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge badge-${statusTone(status)}`}>{shipmentStatusLabel(status)}</span>;
}
