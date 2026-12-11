import { useQuery } from '@tanstack/react-query'
import { bracketFrom, EMPTY_BRACKET, type Bracket } from '../lib/bracket'
import { buildScoreboardUrl } from '../lib/espn'
import type { EspnScoreboardResponse } from '../types/espn'

/**
 * The playoff bracket for a season.
 *
 * The postseason list is a separate request from the week's scoreboard —
 * same endpoint, `seasontype=3`, which returns every bowl plus the eleven
 * playoff games. It changes a few times a month at most, so it is polled
 * far less often than anything live; the scores inside it come from the
 * same payload and refresh with it.
 */
async function fetchPostseason(year: number): Promise<EspnScoreboardResponse> {
  const res = await fetch(`${buildScoreboardUrl(String(year))}&seasontype=3`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`ESPN postseason request failed: ${res.status}`)
  return res.json() as Promise<EspnScoreboardResponse>
}

export function useBracket(year: number): { bracket: Bracket; isLoading: boolean } {
  const query = useQuery({
    queryKey: ['postseason', year],
    queryFn: () => fetchPostseason(year),
    staleTime: 60_000,
    refetchInterval: 120_000,
    retry: 1,
  })
  return {
    // A failed or still-loading request yields an empty bracket, and the
    // screen draws nothing rather than an empty frame — the same way the
    // standings tables lose a column rather than the page.
    bracket: query.data ? bracketFrom(query.data) : EMPTY_BRACKET,
    isLoading: query.isLoading,
  }
}
