import { notFound } from "next/navigation";
import { PlaceholderPage } from "@/app/placeholder-page";
const pages: Record<string, { title: string; description: string }> = {
  websites: { title: "Websites", description: "Manage the sites and pages in your monitoring workspace." },
  "visual-changes": { title: "Visual Changes", description: "Review visual differences captured by scheduled checks." },
  baselines: { title: "Baselines", description: "Manage approved screenshot baselines and their versions." },
  uptime: { title: "Uptime", description: "Configure HTTP availability and keyword checks." },
  "domain-ssl": { title: "Domain & SSL Monitoring", description: "Track domain registration and certificate expiry." },
  incidents: { title: "Incidents", description: "Review and track monitoring incidents." },
  notifications: { title: "Notifications", description: "Configure email, chat and webhook delivery." },
  history: { title: "History", description: "Browse monitoring activity and audit events." },
  settings: { title: "Settings", description: "Manage workspace preferences and integrations." },
  admin: { title: "Admin", description: "Manage users, roles and workspace administration." },
};
export function generateStaticParams() { return Object.keys(pages).map(section => ({ section })); }
export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) { const { section } = await params; const page = pages[section]; if (!page) notFound(); return <PlaceholderPage {...page}/>; }
