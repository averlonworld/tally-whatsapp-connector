/**
 * Which proxies in front of the connector are trusted to report the visitor's address (X-Forwarded-For):
 * this machine, private networks (nginx, Docker), and Cloudflare's servers (https://www.cloudflare.com/ips/).
 * TRUSTED_PROXIES in .env adds more (comma separated addresses or ranges, e.g. 203.0.113.0/24).
 */
const net = require('net');

const CLOUDFLARE_V4 = ['173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14',
  '172.64.0.0/13', '131.0.72.0/22'];
const CLOUDFLARE_V6 = ['2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32'];
const LOCAL_V4 = ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16'];
const LOCAL_V6 = ['::1/128', 'fc00::/7', 'fe80::/10'];

const list = new net.BlockList();
const add = (cidr) => {
  const [ip, bits] = String(cidr).trim().split('/');
  const type = net.isIPv6(ip) ? 'ipv6' : net.isIPv4(ip) ? 'ipv4' : null;
  if (!type) return;
  if (bits === undefined) list.addAddress(ip, type); else list.addSubnet(ip, Number(bits), type);
};
[...CLOUDFLARE_V4, ...CLOUDFLARE_V6, ...LOCAL_V4, ...LOCAL_V6].forEach(add);
String(process.env.TRUSTED_PROXIES || '').split(',').filter(Boolean).forEach(add);

/** Express "trust proxy" function: is this hop a proxy we trust? */
function trusted(addr) {
  let ip = String(addr || '').trim();
  if (ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7))) ip = ip.slice(7); // IPv4 written as IPv6
  if (net.isIPv4(ip)) return list.check(ip, 'ipv4');
  if (net.isIPv6(ip)) return list.check(ip, 'ipv6');
  return false;
}

module.exports = { trusted };
