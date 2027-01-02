import { AlertCircle, ChefHat, LoaderCircle, WifiOff } from "lucide-react";
import { KITCHEN_LANES } from "../Config/kitchenConfig";
import type { KitchenCancelledAlert, KitchenTicket, KitchenLaneStatus, KitchenStatus } from "../Types/kitchen";
import { KitchenTicketCard } from "./KitchenTicketCard";

interface Props {
  tickets: KitchenTicket[];
  isLoading: boolean;
  error: string;
  isOnline?: boolean;
  isConnected: boolean;
  now: number;
  serverNow?: number;
  role: string;
  updatingKeys: Set<string>;
  onRefresh: () => void;
  onAdvanceItem: (ticket: KitchenTicket, itemId: string, target: KitchenStatus) => void;
  onAdvanceTicket: (ticket: KitchenTicket, from: KitchenStatus, target: KitchenStatus) => void;
  onVanishItem: (ticketId: string, itemId: string) => void;
  onVanishAll: (ticketId: string) => void;
  cancelledAlert: KitchenCancelledAlert | null;
  onDismissCancelledAlert: () => void;
}

function itemBelongsToLane(ticket: KitchenTicket, item: KitchenTicket["items"][number], laneStatus: KitchenLaneStatus) {
  const itemStatus = item.kitchenStatus ?? ticket.kitchenStatus;
  if (itemStatus === laneStatus) return true;
  if (itemStatus !== "CANCELLED") return false;
  if (item.cancelledFromStatus) return item.cancelledFromStatus === laneStatus;
  return ticket.cancelledMidPrep === (laneStatus === "READY" ? "after_prep" : "mid_prep") && laneStatus !== "QUEUED";
}

export function KitchenBoard(props: Props) {
  const isOnline = props.isOnline !== false;
  return (
    <main className="board-main">
      {!isOnline ? (
        <div className="sync-banner offline-banner" role="status" data-testid="kds-offline-banner">
          <WifiOff size={14} aria-hidden="true" />
          <span>Offline mode — showing cached kitchen orders. Updates are paused until back online.</span>
        </div>
      ) : (
        !props.isConnected && (
          <div className="sync-banner">
            <span className="connection-dot" />
            Live connection is reconnecting. Orders sync automatically every 2 seconds until it recovers.
          </div>
        )
      )}
      {props.role === "WAITER" && (
        <div className="sync-banner" role="status">
          <ChefHat size={16} />
          Waiter view only shows assigned chair orders. Sign in as COOK for this hotel to see manager takeaway orders as PARCEL and update their kitchen status.
        </div>
      )}
      {isOnline && props.error && (
        <div className="error-banner" role="alert">
          <AlertCircle size={18} /><span>{props.error}</span>
          <button type="button" onClick={props.onRefresh}>Retry</button>
        </div>
      )}
      {props.cancelledAlert && (
        <div className="kitchen-cancelled-banner" role="alert" aria-live="assertive">
          <AlertCircle size={16} aria-hidden="true" />
          <strong>Order #{props.cancelledAlert.orderNumber} cancelled</strong>
          {props.cancelledAlert.reason && <span>Reason: {props.cancelledAlert.reason}</span>}
          <button type="button" onClick={props.onDismissCancelledAlert}>Dismiss</button>
        </div>
      )}
      {isOnline && props.isLoading && props.tickets.length === 0 ? (
        <div className="board-state"><LoaderCircle className="spin" size={28} /><span>Loading kitchen orders…</span></div>
      ) : (
        <div className="lane-grid">
          {KITCHEN_LANES.map((lane) => {
            const tickets = props.tickets
              .filter((ticket) => ticket.items.some((item) => itemBelongsToLane(ticket, item, lane.status)))
              .sort((a, b) => new Date(b.kitchenUpdatedAt ?? b.createdAt).getTime() - new Date(a.kitchenUpdatedAt ?? a.createdAt).getTime());
            const count = tickets.reduce((total, ticket) => total + ticket.items.filter((item) => itemBelongsToLane(ticket, item, lane.status)).length, 0);
            return (
              <KitchenLane
                key={lane.status}
                status={lane.status}
                label={lane.label}
                color={lane.color}
                tickets={tickets}
                count={count}
                now={props.now}
                serverNow={props.serverNow}
                role={props.role}
                isOffline={!isOnline}
                updatingKeys={props.updatingKeys}
                onAdvanceItem={props.onAdvanceItem}
                onAdvanceTicket={props.onAdvanceTicket}
                onVanishItem={props.onVanishItem}
                onVanishAll={props.onVanishAll}
              />
            );
          })}
        </div>
      )}
    </main>
  );
}

function KitchenLane(props: {
  status: KitchenLaneStatus;
  label: string;
  color: "blue" | "orange" | "green";
  tickets: KitchenTicket[];
  count: number;
  now: number;
  serverNow?: number;
  role: string;
  isOffline?: boolean;
  updatingKeys: Set<string>;
  onAdvanceItem: Props["onAdvanceItem"];
  onAdvanceTicket: Props["onAdvanceTicket"];
  onVanishItem: Props["onVanishItem"];
  onVanishAll: Props["onVanishAll"];
}) {
  return (
    <section
      className={"lane lane-" + props.color}
      aria-label={props.label + " orders"}
    >
      <header className="lane-header">
        <div className="lane-title"><span className="lane-indicator" /><h2>{props.label}</h2></div>
        <span className="lane-count">{props.count}</span>
      </header>
      <div className="lane-content">
        {props.tickets.length ? props.tickets.map((ticket) => (
          <KitchenTicketCard
            key={ticket.id}
            ticket={ticket}
            laneStatus={props.status}
            now={props.now}
            serverNow={props.serverNow}
            role={props.role}
            isUpdating={props.updatingKeys.has(ticket.id + ":bulk")}
            isOffline={props.isOffline}
            updatingKeys={props.updatingKeys}
            onAdvanceItem={props.onAdvanceItem}
            onAdvanceTicket={props.onAdvanceTicket}
            onVanishItem={props.onVanishItem}
            onVanishAll={props.onVanishAll}
          />
        )) : (
          <div className="lane-empty">
            <ChefHat size={22} />
            <span>No orders in {props.label.toLowerCase()}</span>
          </div>
        )}
      </div>
    </section>
  );
}
