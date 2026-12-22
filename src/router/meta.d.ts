import 'vue-router'

declare module 'vue-router' {
  interface RouteMeta {
    /** Human title (document title + placeholder heading). */
    title: string
    /** Which workstream owns the real view behind this route (Phase 0 ships stubs). */
    owner: 'shell' | 'prep' | 'dm-console' | 'player'
    /** none: public. owner: signed-in DM. member: any signed-in session (owner or guest). */
    requires: 'none' | 'owner' | 'member'
    /** Which chrome to render. */
    area: 'dm' | 'player' | 'public'
    /**
     * `fill`: on tablet/desktop the shell is exactly the viewport height and the view fills the
     * main region without padding or shell scrolling (the view scrolls its own regions).
     * Defaults to `default` (padded, scrolling main region).
     */
    layout?: 'default' | 'fill'
  }
}
