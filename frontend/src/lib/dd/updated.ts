// A worker that never ran its script, on a page left open across a deploy:
// the page's copy names a file the site no longer serves (each build's files
// have their own names, and the site keeps only the newest). REQUIREMENTS E9.

/** What History says when a worker's file has gone: a reload fixes it. */
export const UPDATED = 'the app has been updated. Reload the page.';

/** True when `url` is no longer on the site (a 404). Offline, or any other
 *  answer, is not that: the caller retries or says to check the connection. */
export async function goneAfterDeploy(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { method: 'HEAD', cache: 'no-store' })).status === 404;
  } catch {
    return false;
  }
}
