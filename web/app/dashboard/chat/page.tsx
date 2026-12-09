import type { Metadata } from "next"

import { ChatPanel } from "@/components/dashboard/chat-panel"
import { DashboardPageHeader } from "@/components/dashboard/page-header"

export const metadata: Metadata = {
  title: "Chat",
}

export default function ChatPage() {
  return (
    <div className="mx-auto max-w-4xl">
      <DashboardPageHeader
        kicker="Assistant"
        title="Chat"
        description="Ask questions about trains, routes, and bookings. Replies will appear here once the assistant is connected."
      />

      <ChatPanel />
    </div>
  )
}
