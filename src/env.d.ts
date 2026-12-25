/// <reference types="astro/client" />

interface Window {
  /** The number of an answer that was pressed before the page was ready. */
  early?: string;
  started?: boolean;
}
