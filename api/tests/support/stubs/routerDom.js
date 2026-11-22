// Stands in for react-router-dom in a screen test: the address is the test's (globalThis.__ROUTER__ = { search, navigated }).
import { createElement } from 'react';

const router = () => (globalThis.__ROUTER__ ||= { search: '', navigated: [] });
export const useSearchParams = () => [
  new URLSearchParams(router().search),
  (next, options) => { router().search = String(new URLSearchParams(next)); router().last = options; },
];
export const useNavigate = () => (to, options) => { router().navigated.push({ to, options }); };
export const useLocation = () => ({ pathname: '/dashboard', search: router().search, state: null });
export const useParams = () => ({});
export const Link = ({ to, children, ...rest }) => createElement('a', { href: String(to), ...rest }, children);
export const NavLink = Link;
export const Navigate = () => null;
