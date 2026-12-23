import { lazy, Suspense } from 'react'
import {
  createBrowserRouter,
  createMemoryRouter,
  type RouteObject,
} from 'react-router-dom'

import type { RouteMotion } from '../ui/motion'
import { AppChrome } from './AppChrome'
import { FORMAT_PREVIEW_ROUTE, FORMAT_PREVIEW_TITLE, FormatPreview } from './FormatPreview'
import { Generate } from './Generate'
import { ONBOARDING_ROUTE, OnboardingOnly, Protected, PublicOnly } from './guards'
import { History } from './History'
import { Home } from './Home'
import { Hyrox } from './Hyrox'
import { Login } from './Login'
import { LocationSettings } from './LocationSettings'
import { NotFound } from './NotFound'
import { Onboarding, ONBOARDING_TITLE } from './Onboarding'
import { ReviewRoute } from './ReviewRoute'
import { RootLayout } from './RootLayout'
import { SessionDetail } from './SessionDetail'
import { Settings } from './Settings'
import { Summary } from './Summary'
import { Welcome } from './Welcome'
import { Workout } from './Workout'

/**
 * DS-07's gallery, in development only.
 *
 * `import.meta.env.DEV` is a compile-time constant: in a build it is `false`,
 * the conditional folds to an empty list, and the `import()` inside the dead
 * branch goes with it — so no chunk, no stylesheet and no specimen text is ever
 * emitted for `/dev/gallery`. That is what makes "excluded from production
 * bundles" a property of the build rather than a promise, and
 * `src/dev/prod-exclusion.test.ts` proves it against real build output.
 *
 * The gallery declares its own sections below `dev/gallery/*`, so the app router
 * knows one path rather than four.
 */
const DevGallery = import.meta.env.DEV
  ? lazy(async () => ({
      default: (await import('../dev/GalleryRoute')).GalleryRoute,
    }))
  : null

/**
 * How each route is arrived at (IA.md, each screen's Motion line). `AppChrome`
 * reads this off the matched route and gives the screen the shipped
 * `.route-enter-*` for the direction it resolves to.
 *
 * `depth` is the route's place in the flow — arriving somewhere shallower is
 * going back, whatever kind of navigation carried it. The workout is a focus
 * mode, entered upward and left downward; a review is handed up from
 * generation; the gallery and the fallback sit outside the flow and cut in.
 */
function motion(route: RouteMotion): { motion: RouteMotion } {
  return { motion: route }
}

const devRoutes: RouteObject[] = DevGallery
  ? [
      {
        path: 'dev/gallery/*',
        handle: motion({ depth: 0, arrive: 'fade' }),
        // A `React.lazy` element rather than a route-level `lazy`: the route
        // tree stays synchronous, so a gallery URL gets its atmosphere and its
        // shell on the first paint and only the gallery's own contents wait for
        // their chunk.
        element: (
          <Suspense fallback={null}>
            <DevGallery />
          </Suspense>
        ),
      },
    ]
  : []

// A pathless layout route, so DS-06's atmosphere mounts once above every screen.
export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    children: [
      {
        element: <AppChrome />,
        children: [
          // AUTH-03 — the guard is the route's, not the screen's. IA.md §1
          // calls that out explicitly: whether a visitor may see a screen is a
          // property of the route they asked for, so a screen cannot forget to
          // ask, and a reader can see the whole guard map in one place.
          {
            path: '/',
            handle: motion({ depth: 3 }),
            element: (
              <Protected title="CLEAR">
                <Home />
              </Protected>
            ),
          },
          ...([
            ['/hyrox', 'overview'],
            ['/hyrox/setup', 'setup'],
            ['/hyrox/day/:date', 'day'],
            ['/hyrox/workout/:id', 'workout'],
            ['/hyrox/:unknown/*', 'unknown'],
          ] as const).map(([path, page]) => ({
            path,
            handle: motion({ depth: page === 'overview' ? 4 : 5 }),
            element: (
              <Protected title="HYROX">
                <Hyrox page={page} />
              </Protected>
            ),
          })),
          // ONB-01 — `authed + not onboarded` (IA.md §1). Every protected route
          // redirects a not-onboarded user here, and this guard sends an
          // onboarded one Home, so the wizard is strictly first-run.
          {
            path: ONBOARDING_ROUTE,
            handle: motion({ depth: 2 }),
            element: (
              <OnboardingOnly title={ONBOARDING_TITLE}>
                <Onboarding />
              </OnboardingOnly>
            ),
          },
          // EXE-01 — `protected + active session` (IA.md §1). Auth is the
          // guard's; whether there is a session to render is a fact about the
          // rows, and `Workout` redirects Home when there is not.
          {
            path: '/workout',
            handle: motion({ depth: 6, focus: true }),
            element: (
              <Protected title="Workout">
                <Workout />
              </Protected>
            ),
          },
          // GEN-04 — `protected` (IA.md §1). What the screen needs before it
          // can be filled in is a place to train, which is a fact about the
          // rows rather than the route, so the screen asks for it and offers
          // the way to add one when there is none.
          {
            path: '/generate',
            handle: motion({ depth: 4 }),
            element: (
              <Protected title="Generate">
                <Generate />
              </Protected>
            ),
          },
          // FAV-01 — `protected`, and nothing more. What there is to review is
          // carried in the route's own state and parsed on arrival, so "is
          // there a workout here" is a fact about the entry rather than about
          // the user; the screen answers an entry that carries none rather than
          // redirecting, because Home navigates here on a successful generation
          // and a redirect would bounce between the two.
          {
            path: '/review',
            handle: motion({ depth: 5, arrive: 'up' }),
            element: (
              <Protected title="Review">
                <ReviewRoute />
              </Protected>
            ),
          },
          // HIST-01 — `protected` (IA.md §1), at the Full atmosphere every
          // production screen uses. In from Home's recents, out to Home.
          {
            path: '/history',
            handle: motion({ depth: 4 }),
            element: (
              <Protected title="History">
                <History />
              </Protected>
            ),
          },
          // HIST-01's detail — protected, at the shared Full atmosphere. In
          // from History's rows and
          // Home's recents. Whether the id names one of the user's sessions is
          // a fact about the rows (RLS), so the screen answers it with its
          // error state rather than the route with a redirect.
          {
            path: '/history/:id',
            handle: motion({ depth: 5 }),
            element: (
              <Protected title="Workout">
                <SessionDetail />
              </Protected>
            ),
          },
          {
            path: '/welcome',
            handle: motion({ depth: 0 }),
            element: (
              <PublicOnly title="Welcome">
                <Welcome />
              </PublicOnly>
            ),
          },
          // SUM-01 — `protected` is the whole of the route's guard. "A
          // completed session" is not a question a route can answer: it is a
          // fact about the data, so the screen asks for it and redirects Home
          // when there is none (IA.md §1, state-dependent guards).
          {
            path: '/summary',
            handle: motion({ depth: 4 }),
            element: (
              <Protected title="Summary">
                <Summary />
              </Protected>
            ),
          },
          {
            path: '/login',
            handle: motion({ depth: 1 }),
            element: (
              <PublicOnly title="Sign in">
                <Login />
              </PublicOnly>
            ),
          },
          // SET-01 — `protected` (IA.md §1). The hub answers every question
          // onboarding asked; its four sub-views are SET-02's, and none of
          // them is routed until the screen behind it exists.
          {
            path: '/settings',
            handle: motion({ depth: 4 }),
            element: (
              <Protected title="Settings">
                <Settings />
              </Protected>
            ),
          },
          {
            path: '/settings/locations',
            handle: motion({ depth: 5 }),
            element: (
              <Protected title="Places and equipment">
                <LocationSettings />
              </Protected>
            ),
          },
          // E06 — `protected`, reached from Settings. Read-only and fixed: the
          // screen holds no client and reads no query, and it is not the
          // developer gallery, which stays behind `devRoutes`.
          {
            path: FORMAT_PREVIEW_ROUTE,
            handle: motion({ depth: 5 }),
            element: (
              <Protected title={FORMAT_PREVIEW_TITLE}>
                <FormatPreview />
              </Protected>
            ),
          },
          ...devRoutes,
          {
            path: '*',
            handle: motion({ depth: 0, arrive: 'fade' }),
            element: <NotFound />,
          },
        ],
      },
    ],
  },
]

export const appRouter = createBrowserRouter(routes)

export function createTestRouter(initialEntries: string[]) {
  return createMemoryRouter(routes, { initialEntries })
}
