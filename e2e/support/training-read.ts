/** Only the first, empty activity page for the fixture's own training history. */
export function isActivityPage(url: URL, owner: string) {
  const query = url.searchParams
  return url.pathname === '/rest/v1/hyrox_activities' &&
    query.getAll('user_id').length === 1 && query.get('user_id') === 'eq.' + owner &&
    query.get('offset') === '0' && query.get('limit') === '250'
}
