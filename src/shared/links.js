// Reconhece para onde um link de compra ou download grátis do SoundCloud leva.

// "gate": download grátis em troca de seguir/curtir/compartilhar. "store": loja para comprar.
const SITES = [
  ['hypeddit.com', 'Hypeddit', 'gate'],
  ['droploud.com', 'Droploud', 'gate'],
  ['toneden.io', 'ToneDen', 'gate'],
  ['fanlink.to', 'Fanlink', 'gate'],
  ['fanlink.tv', 'Fanlink', 'gate'],
  ['gate.fm', 'Gate.fm', 'gate'],
  ['beatport.com', 'Beatport', 'store'],
  ['bandcamp.com', 'Bandcamp', 'store'],
  ['traxsource.com', 'Traxsource', 'store'],
  ['junodownload.com', 'Juno Download', 'store'],
  ['music.apple.com', 'Apple Music', 'store'],
  ['itunes.apple.com', 'iTunes', 'store'],
  ['amazon.com', 'Amazon', 'store'],
  ['spotify.com', 'Spotify', 'other'],
  ['linktr.ee', 'Linktree', 'other'],
  ['dropbox.com', 'Dropbox', 'other'],
  ['drive.google.com', 'Google Drive', 'other'],
  ['mediafire.com', 'MediaFire', 'other'],
];

/** `null` quando o endereço não é http(s). */
export function classifyLink(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const site = SITES.find(([domain]) => host === domain || host.endsWith(`.${domain}`));
  return { url: url.href, name: site ? site[1] : host, kind: site ? site[2] : 'other' };
}
