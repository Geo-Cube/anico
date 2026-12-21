import { Menu, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { canAdminister, useCurrentSession, UserMenu } from '@/features/auth';
import { TestAccountBanner } from '@/features/test-accounts';
import { cn } from '@/shared/lib/cn';
import { Button } from '@/shared/ui/button';
import { Logo } from '@/shared/ui/logo';

const navClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'rounded-lg px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition xl:py-2',
    isActive
      ? 'bg-accent text-accent-foreground'
      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
  );

export function AppLayout() {
  const session = useCurrentSession();
  // Below `xl` the navigation is a drop-down panel toggled from the header. It
  // belongs to the location it was opened at, so any navigation (nav link,
  // logo, user menu, history) closes it.
  const location = useLocation();
  const [openAt, setOpenAt] = useState<string | null>(null);
  // Forget the panel once the location changes; a kept key would reopen it on
  // a history step back to that entry.
  if (openAt !== null && openAt !== location.key) setOpenAt(null);
  const menuOpen = openAt === location.key;
  const toggleRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpenAt(null);
      toggleRef.current?.focus();
    };
    // From `xl` the links are inline again, so the open panel is dropped.
    const wide = window.matchMedia('(min-width: 80rem)');
    const onWide = () => {
      if (wide.matches) setOpenAt(null);
    };
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);
    wide.addEventListener('change', onWide);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKeyDown);
      wide.removeEventListener('change', onWide);
    };
  }, [menuOpen]);

  return (
    <div className="min-h-screen">
      {menuOpen && (
        <div
          aria-hidden
          className="fixed inset-0 z-10 bg-foreground/20 xl:hidden"
          onClick={() => setOpenAt(null)}
        />
      )}
      <header className="sticky top-0 z-20 border-b border-border bg-card/95 backdrop-blur">
        <div className="relative mx-auto flex h-16 max-w-[1480px] items-center gap-2 px-4 sm:h-[72px] sm:gap-4 sm:px-5 md:px-9 2xl:gap-8">
          <Button
            ref={toggleRef}
            variant="ghost"
            size="icon"
            className="-ml-2 xl:hidden"
            aria-expanded={menuOpen}
            aria-controls="main-navigation"
            aria-label={menuOpen ? 'Zavřít menu' : 'Otevřít menu'}
            onClick={() => setOpenAt(menuOpen ? null : location.key)}
          >
            {menuOpen ? <X aria-hidden /> : <Menu aria-hidden />}
          </Button>
          <NavLink to="/" aria-label="AniCo – přehled">
            <Logo labelClassName="sr-only sm:not-sr-only" />
          </NavLink>
          <nav
            id="main-navigation"
            aria-label="Hlavní navigace"
            className={cn(
              'xl:static xl:flex xl:max-h-none xl:flex-row xl:items-center xl:gap-1 xl:overflow-visible xl:border-0 xl:bg-transparent xl:p-0 xl:shadow-none',
              menuOpen
                ? 'absolute inset-x-0 top-full flex max-h-[calc(100dvh-4rem)] flex-col gap-1 overflow-y-auto border-b border-border bg-card px-4 py-3 shadow-lg sm:px-5 md:px-9'
                : 'hidden',
            )}
          >
            <NavLink to="/" end className={navClass}>
              Přehled
            </NavLink>
            <NavLink to="/zvirata" className={navClass}>
              Moje zvířata
            </NavLink>
            <NavLink to="/nabidky" className={navClass}>
              Nabídky
            </NavLink>
            <NavLink to="/moje-nabidky" className={navClass}>
              Moje nabídky
            </NavLink>
            <NavLink to="/moje-poptavky" className={navClass}>
              Moje poptávky
            </NavLink>
            {canAdminister(session) && (
              <NavLink to="/administrace/chovatele" className={navClass}>
                Administrace
              </NavLink>
            )}
            {session.canUseTestAccounts && (
              <NavLink to="/testovaci-ucty" className={navClass}>
                Testovací účty
              </NavLink>
            )}
          </nav>
          <div className="ml-auto shrink-0">
            <UserMenu />
          </div>
        </div>
      </header>
      {/* Covered by the open menu: out of reach for Tab and assistive tech. */}
      <div inert={menuOpen}>
        <TestAccountBanner />
        <main className="mx-auto max-w-[1480px] px-4 py-6 sm:px-5 sm:py-7 md:px-9 md:py-9">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
