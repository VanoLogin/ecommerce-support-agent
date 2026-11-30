/** Support tickets: conversations handed over to a human operator. */
import type { RecordStore } from "../storage/record-store.js";
import { newId } from "./ids.js";
import type { Ticket } from "./types.js";

const TICKETS = "tickets";

export interface TicketService {
  open(input: Omit<Ticket, "id" | "createdAt">): Promise<Ticket>;
  list(): Promise<Ticket[]>;
}

export function createTicketService(deps: { records: RecordStore; now: () => Date }): TicketService {
  return {
    async open(input) {
      const ticket: Ticket = { id: newId("TKT"), createdAt: deps.now().toISOString(), ...input };
      await deps.records.put(TICKETS, ticket);
      return ticket;
    },
    async list() {
      const tickets = await deps.records.list<Ticket>(TICKETS);
      return tickets.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
  };
}
