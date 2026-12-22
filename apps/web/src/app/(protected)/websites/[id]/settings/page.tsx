import { WebsiteSettings } from "@/components/websites/website-settings";

export default async function WebsiteSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const page = Array.isArray(query.page) ? query.page[0] : query.page;
  return <WebsiteSettings websiteId={id} initialPageId={page} />;
}
