/* Area XVI · NET deck: the network devices behind the ingest edge, configured like real routers and switches.
 *
 * Four devices (an edge router, an L3 core switch, two access switches) and the servers plugged into them, each
 * with a full IOS-style configuration: interfaces (static IPs, DHCP, shutdown, speed, duplex, MTU, TCP MSS),
 * switchports (access, trunk, allowed and native VLANs, voice VLAN, port security, portfast, BPDU guard),
 * EtherChannel (LACP, PAgP, static), VLANs and SVIs, static routes, OSPF (networks, areas, passive interfaces,
 * costs, timers, default origination, redistribution), BGP neighbours, standard and extended ACLs, NAT (PAT,
 * static, port forwards), DHCP pools and relays, HSRP, SSH, users, enable secret, vty lines, NTP, syslog, SNMP,
 * banners, CDP/LLDP and spanning tree.
 *
 * The configuration is not decoration: forwarding is computed from it. VLANs are bridged across trunks, port
 * channels bundle or suspend, OSPF forms adjacencies only when areas, timers and MTUs agree, routes are chosen by
 * longest prefix and administrative distance, and probes walk packets hop by hop through ACLs and NAT and back.
 *
 * A CLI with exec, privileged and configuration modes (abbreviations, `no`, `do`, `?`, `| include`), running and
 * startup configs (`write memory`, `reload` loses what was not saved), and a config store: every change is backed
 * up as a version with author and message, versions can be diffed, approved as the baseline, restored, exported
 * and imported as .cfg text. Outside incidents the whole lab is kept in browser storage.
 *
 * window.NetDev = { W, cli, act, probes, compliance, diagnose, steward, calc, vlsm, summarize, render, diff, ... }
 */
(() => {
  const SIM = () => window.NetSim, LS = 'area16-netlab-v1';
  const clone = o => JSON.parse(JSON.stringify(o));
  // ---------------------------------------------------------------- IPv4
  const ip2n = s => { const p = String(s).split('.'); if (p.length !== 4) return null; let n = 0; for (const x of p) { if (!/^\d{1,3}$/.test(x) || +x > 255) return null; n = n * 256 + +x; } return n; };
  const n2ip = n => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255].join('.');
  const len2m = l => l <= 0 ? 0 : (0xffffffff << (32 - l)) >>> 0;
  const m2len = m => { const n = typeof m === 'number' ? m : ip2n(m); if (n == null) return null; let l = 0; while (l < 32 && (n & (0x80000000 >>> l)) !== 0) l++; return len2m(l) === n ? l : null; };
  const w2len = w => { const n = ip2n(w); return n == null ? null : m2len((~n) >>> 0); };
  const netOf = (ip, l) => (ip2n(ip) & len2m(l)) >>> 0;
  const inNet = (ip, net, l) => ip2n(ip) != null && netOf(ip, l) === ((ip2n(net) & len2m(l)) >>> 0);
  const mlen = mask => m2len(mask);
  const PRIV = ip => inNet(ip, '10.0.0.0', 8) || inNet(ip, '172.16.0.0', 12) || inNet(ip, '192.168.0.0', 16);
  function calc(input) {
    const s = String(input).trim(); let ip, l;
    let m = s.match(/^(\d+\.\d+\.\d+\.\d+)\s*\/\s*(\d{1,2})$/); if (m) { ip = m[1]; l = +m[2]; }
    else if ((m = s.match(/^(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+)$/))) { ip = m[1]; l = mlen(m[2]); if (l == null) { const w = w2len(m[2]); if (w == null) return { err: `${m[2]} is not a contiguous mask` }; l = w; } }
    else if ((m = s.match(/^(\d+\.\d+\.\d+\.\d+)$/))) { ip = m[1]; const a = +ip.split('.')[0]; l = a < 128 ? 8 : a < 192 ? 16 : 24; }
    else return { err: 'Enter an address with a prefix (10.40.20.0/24) or a mask (10.40.20.0 255.255.255.0)' };
    if (ip2n(ip) == null || l > 32) return { err: 'Not a valid IPv4 address or prefix' };
    const n = netOf(ip, l), b = (n | (~len2m(l) >>> 0)) >>> 0, size = 2 ** (32 - l), hosts = l >= 31 ? (l === 31 ? 2 : 1) : size - 2, a = +ip.split('.')[0];
    return { ip, len: l, mask: n2ip(len2m(l)), wild: n2ip((~len2m(l)) >>> 0), net: n2ip(n), bcast: n2ip(b), first: n2ip(l >= 31 ? n : n + 1), last: n2ip(l >= 31 ? b : b - 1), size, hosts, cls: a < 128 ? 'A' : a < 192 ? 'B' : a < 224 ? 'C' : a < 240 ? 'D (multicast)' : 'E', priv: PRIV(ip) ? 'private (RFC 1918)' : inNet(ip, '100.64.0.0', 10) ? 'shared (CGNAT)' : inNet(ip, '127.0.0.0', 8) ? 'loopback' : inNet(ip, '169.254.0.0', 16) ? 'link-local' : /^(192\.0\.2|198\.51\.100|203\.0\.113)\./.test(ip) ? 'documentation' : 'public',
      bin: [ip, n2ip(len2m(l))].map(x => x.split('.').map(o => (+o).toString(2).padStart(8, '0')).join('.')), hostPart: 32 - l, isNet: ip2n(ip) === n };
  }
  function vlsm(base, reqs) {
    const b = calc(base); if (b.err) return { err: b.err }; const rows = []; let cur = ip2n(b.net); const end = ip2n(b.bcast);
    const need = reqs.map(r => ({ ...r, len: (() => { let l = 30; while (l > 0 && 2 ** (32 - l) - 2 < r.hosts) l--; return r.hosts <= 2 ? 30 : l; })() })).sort((x, y) => x.len - y.len || y.hosts - x.hosts);
    for (const r of need) { const size = 2 ** (32 - r.len); cur = Math.ceil(cur / size) * size; if (cur + size - 1 > end) return { err: `${r.name} (${r.hosts} hosts) does not fit in ${b.net}/${b.len}`, rows };
      rows.push({ name: r.name, hosts: r.hosts, net: n2ip(cur), len: r.len, mask: n2ip(len2m(r.len)), first: n2ip(cur + 1), last: n2ip(cur + size - 2), bcast: n2ip(cur + size - 1), usable: size - 2, waste: size - 2 - r.hosts }); cur += size; }
    return { rows, used: rows.reduce((a, r) => a + r.usable + 2, 0), total: b.size, free: n2ip(cur) };
  }
  function summarize(list) {
    const nets = list.map(s => calc(s)).filter(x => !x.err); if (!nets.length) return { err: 'Enter one network per line' };
    let lo = Math.min(...nets.map(x => ip2n(x.net))), hi = Math.max(...nets.map(x => ip2n(x.bcast))), l = 32; while (l > 0 && netOf(n2ip(lo), l) !== netOf(n2ip(hi), l)) l--;
    const n = netOf(n2ip(lo), l), cover = 2 ** (32 - l), used = nets.reduce((a, x) => a + x.size, 0); return { net: n2ip(n), len: l, mask: n2ip(len2m(l)), wild: n2ip((~len2m(l)) >>> 0), extra: cover - used };
  }
  // ---------------------------------------------------------------- names
  const IFT = [['gigabitethernet', 'GigabitEthernet'], ['fastethernet', 'FastEthernet'], ['tengigabitethernet', 'TenGigabitEthernet'], ['vlan', 'Vlan'], ['port-channel', 'Port-channel'], ['loopback', 'Loopback'], ['tunnel', 'Tunnel']];
  function IFN(s) { const m = String(s).replace(/\s+/g, '').match(/^([a-zA-Z-]+)([\d/.]+)$/); if (!m) return null; const p = m[1].toLowerCase();
    if (p === 'g' || p === 'gi' || p === 'gig') return 'GigabitEthernet' + m[2]; if (p === 'te' || p === 'ten') return 'TenGigabitEthernet' + m[2]; if (p === 'f' || p === 'fa') return 'FastEthernet' + m[2]; if (p === 'po') return 'Port-channel' + m[2]; if (p === 'lo') return 'Loopback' + m[2]; if (p === 'vl') return 'Vlan' + m[2]; if (p === 'tu') return 'Tunnel' + m[2];
    for (const [f, c] of IFT) if (f.startsWith(p) && p.length >= 2) return c + m[2]; return null; }
  const SH = n => n.replace('TenGigabitEthernet', 'Te').replace('GigabitEthernet', 'Gi').replace('FastEthernet', 'Fa').replace('Port-channel', 'Po').replace('Loopback', 'Lo').replace('Vlan', 'Vl').replace('Tunnel', 'Tu');
  const isPhys = n => /^(Gigabit|FastE|TenG)/.test(n);
  const vlist = s => { if (s == null) return []; const out = new Set(); for (const p of String(s).split(',')) { const m = p.trim().match(/^(\d+)(?:-(\d+))?$/); if (!m) return null; const a = +m[1], b = +(m[2] || m[1]); if (a < 1 || b > 4094 || b < a) return null; for (let v = a; v <= b; v++) out.add(v); } return [...out].sort((x, y) => x - y); };
  const vstr = arr => { if (!arr.length) return 'none'; const s = [...arr].sort((a, b) => a - b), out = []; let i = 0; while (i < s.length) { let j = i; while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++; out.push(j > i + 1 ? `${s[i]}-${s[j]}` : j === i + 1 ? `${s[i]},${s[j]}` : `${s[i]}`); i = j + 1; } return out.join(','); };
  const PORTS = { ftp: 21, ssh: 22, telnet: 23, smtp: 25, domain: 53, bootps: 67, bootpc: 68, tftp: 69, www: 80, http: 80, ntp: 123, snmp: 161, snmptrap: 162, bgp: 179, https: 443, syslog: 514, isakmp: 500 };
  const PNAME = Object.fromEntries(Object.entries({ 22: 'ssh', 23: 'telnet', 53: 'domain', 80: 'www', 123: 'ntp', 161: 'snmp', 179: 'bgp', 443: '443', 514: 'syslog' }));
  const pnum = s => PORTS[String(s).toLowerCase()] ?? (/^\d+$/.test(s) && +s <= 65535 ? +s : null);
  const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h.toString(36); };
  const type9 = s => '$9$' + hash('salt' + s).padEnd(7, 'x').slice(0, 7) + '$' + hash(s + 'pepper') + hash(s);
  const type7 = s => [...String(s)].map((c, i) => (c.charCodeAt(0) ^ 'dsfd;kfoA,.iyewrkldJKD'.charCodeAt(i % 22)).toString(16).padStart(2, '0')).join('').toUpperCase().replace(/^/, '08');

  // ---------------------------------------------------------------- devices, hosts and cabling
  const DEVS = [
    { id: 'wan-r1', kind: 'router', role: 'Edge router (ISP, Kestrel cross-connect, NAT)', ports: ['GigabitEthernet0/0', 'GigabitEthernet0/1', 'GigabitEthernet0/2', 'GigabitEthernet0/3'], mac: '5254.00a1.10' },
    { id: 'core-sw1', kind: 'l3switch', role: 'Core layer-3 switch (gateways, OSPF, DHCP)', ports: [1, 2, 3, 4, 5, 6, 7, 8].map(i => 'GigabitEthernet1/0/' + i), mac: '5254.00b2.20' },
    { id: 'acc-sw1', kind: 'switch', role: 'Access switch, ingest rack', ports: Array.from({ length: 12 }, (_, i) => 'GigabitEthernet0/' + (i + 1)), mac: '5254.00c3.30' },
    { id: 'acc-sw2', kind: 'switch', role: 'Access switch, ops rack', ports: Array.from({ length: 12 }, (_, i) => 'GigabitEthernet0/' + (i + 1)), mac: '5254.00d4.40' }];
  const HOSTS0 = {
    'sftp-1': { ip: '10.40.20.10', len: 24, gw: '10.40.20.1', dns: '10.40.10.53', dhcp: false, svc: ['tcp/22'], role: 'Customer SFTP landing (OpenSSH)' },
    'kafka-1': { ip: '10.40.20.20', len: 24, gw: '10.40.20.1', dns: '10.40.10.53', dhcp: false, svc: ['tcp/9094', 'tcp/443'], role: 'Kafka broker (mTLS 9094) and upload API (443)' },
    'dns-1': { ip: '10.40.10.53', len: 24, gw: '10.40.10.1', dns: '127.0.0.1', dhcp: false, svc: ['udp/53', 'tcp/53'], role: 'Internal DNS resolver' },
    'log-1': { ip: '10.40.10.60', len: 24, gw: '10.40.10.1', dns: '10.40.10.53', dhcp: false, svc: ['udp/514', 'udp/123'], role: 'Syslog collector and NTP server' },
    'jump-1': { ip: '10.40.30.5', len: 24, gw: '10.40.30.1', dns: '10.40.10.53', dhcp: false, svc: ['tcp/22'], role: 'Management jump host' },
    'ops-laptop': { ip: null, len: 24, gw: null, dns: null, dhcp: true, svc: [], role: 'Engineer laptop (DHCP)' },
    'build-2': { ip: '10.40.20.30', len: 24, gw: '10.40.20.1', dns: '10.40.10.53', dhcp: false, svc: ['tcp/22'], role: 'Build agent (new, not racked yet)' } };
  const LINKS = [['wan-r1|GigabitEthernet0/0', 'X:isp'], ['wan-r1|GigabitEthernet0/1', 'core-sw1|GigabitEthernet1/0/1'], ['wan-r1|GigabitEthernet0/2', 'X:kes'],
    ['core-sw1|GigabitEthernet1/0/2', 'acc-sw1|GigabitEthernet0/12'], ['core-sw1|GigabitEthernet1/0/3', 'acc-sw2|GigabitEthernet0/11'], ['core-sw1|GigabitEthernet1/0/4', 'acc-sw2|GigabitEthernet0/12'],
    ['acc-sw1|GigabitEthernet0/1', 'H:sftp-1'], ['acc-sw1|GigabitEthernet0/2', 'H:kafka-1'], ['acc-sw1|GigabitEthernet0/3', 'H:dns-1'], ['acc-sw1|GigabitEthernet0/4', 'H:build-2'],
    ['acc-sw2|GigabitEthernet0/1', 'H:log-1'], ['acc-sw2|GigabitEthernet0/2', 'H:jump-1'], ['acc-sw2|GigabitEthernet0/3', 'H:ops-laptop']];
  const EXT = { isp: { name: 'ISP (AS64500)', ip: '203.0.113.1', len: 30 }, kes: { name: 'Kestrel VPC', ip: '10.90.3.2', len: 30, behind: '10.90.0.0/16', client: '10.90.1.20' } };
  const COMMON = `service password-encryption
enable secret Area16!enable
username netops privilege 15 secret Netops!2026
ip domain-name area16.net
ip name-server 10.40.10.53
ip ssh version 2
crypto key generate rsa modulus 2048
ip access-list standard MGMT-SSH
 10 permit 10.40.30.0 0.0.0.255
logging trap informational
logging host 10.40.10.60
ntp server 10.40.10.60
snmp-server community a16-ro-7Hq RO MGMT-SSH
snmp-server location Colo-2 cage 14
banner motd ^Authorised access only. Area XVI network operations.^
line con 0
 logging synchronous
line vty 0 4
 access-class MGMT-SSH in
 transport input ssh
 login local
 exec-timeout 10 0`;
  const SW_TRUNK = n => ` switchport trunk encapsulation dot1q\n switchport mode trunk\n switchport trunk allowed vlan 10,20,30\n switchport nonegotiate`;
  const ACCESS = (desc, v) => ` description ${desc}\n switchport mode access\n switchport access vlan ${v}\n switchport port-security\n switchport port-security maximum 1\n switchport port-security violation restrict\n spanning-tree portfast\n spanning-tree bpduguard enable`;
  const UNUSED = ` description unused\n switchport mode access\n switchport access vlan 999\n spanning-tree portfast\n spanning-tree bpduguard enable\n shutdown`;
  const BASE = {
    'wan-r1': `hostname wan-r1
${COMMON}
interface Loopback0
 ip address 10.255.0.1 255.255.255.255
interface GigabitEthernet0/0
 description ISP uplink (AS64500, circuit 4471-A)
 ip address 203.0.113.2 255.255.255.252
 ip nat outside
 ip access-group OUTSIDE-IN in
interface GigabitEthernet0/1
 description to core-sw1 Gi1/0/1
 ip address 10.0.0.1 255.255.255.252
 ip nat inside
interface GigabitEthernet0/2
 description Kestrel PrivateLink cross-connect
 ip address 10.90.3.1 255.255.255.252
interface GigabitEthernet0/3
 description unused
 shutdown
router ospf 1
 router-id 10.255.0.1
 network 10.0.0.0 0.0.0.3 area 0
 network 10.255.0.1 0.0.0.0 area 0
 default-information originate
 redistribute static subnets
ip route 0.0.0.0 0.0.0.0 203.0.113.1
ip route 10.90.0.0 255.255.0.0 10.90.3.2
ip access-list standard NAT-INSIDE
 10 permit 10.40.0.0 0.0.255.255
ip access-list extended OUTSIDE-IN
 10 permit tcp any host 203.0.113.2 eq 22
 20 permit tcp any host 203.0.113.2 eq 9094
 30 permit tcp any host 203.0.113.2 established
 40 permit udp any eq domain host 203.0.113.2
 50 permit udp any eq ntp host 203.0.113.2
 60 permit icmp any host 203.0.113.2 echo-reply
 70 deny ip any any log
ip nat inside source list NAT-INSIDE interface GigabitEthernet0/0 overload
ip nat inside source static tcp 10.40.20.10 22 203.0.113.2 22 extendable
ip nat inside source static tcp 10.40.20.20 9094 203.0.113.2 9094 extendable`,
    'core-sw1': `hostname core-sw1
${COMMON}
ip routing
spanning-tree mode rapid-pvst
spanning-tree vlan 10,20,30 priority 4096
ip dhcp excluded-address 10.40.30.1 10.40.30.99
ip dhcp pool MGMT-CLIENTS
 network 10.40.30.0 255.255.255.0
 default-router 10.40.30.1
 dns-server 10.40.10.53
 lease 1
vlan 10
 name SERVERS
vlan 20
 name INGEST
vlan 30
 name MGMT
interface Loopback0
 ip address 10.255.0.2 255.255.255.255
interface GigabitEthernet1/0/1
 description to wan-r1 Gi0/1
 no switchport
 ip address 10.0.0.2 255.255.255.252
interface GigabitEthernet1/0/2
 description to acc-sw1 Gi0/12
${SW_TRUNK()}
interface GigabitEthernet1/0/3
 description to acc-sw2 Gi0/11 (Po1)
${SW_TRUNK()}
 channel-group 1 mode active
interface GigabitEthernet1/0/4
 description to acc-sw2 Gi0/12 (Po1)
${SW_TRUNK()}
 channel-group 1 mode active
${[5, 6, 7, 8].map(i => `interface GigabitEthernet1/0/${i}\n${UNUSED}`).join('\n')}
interface Port-channel1
 description to acc-sw2
${SW_TRUNK()}
interface Vlan10
 description SERVERS gateway
 ip address 10.40.10.1 255.255.255.0
interface Vlan20
 description INGEST gateway
 ip address 10.40.20.1 255.255.255.0
interface Vlan30
 description MGMT gateway
 ip address 10.40.30.1 255.255.255.0
router ospf 1
 router-id 10.255.0.2
 passive-interface Vlan10
 passive-interface Vlan20
 passive-interface Vlan30
 network 10.0.0.0 0.0.0.3 area 0
 network 10.40.0.0 0.0.255.255 area 0
 network 10.255.0.2 0.0.0.0 area 0`,
    'acc-sw1': `hostname acc-sw1
${COMMON}
spanning-tree mode rapid-pvst
vlan 10
 name SERVERS
vlan 20
 name INGEST
vlan 30
 name MGMT
vlan 999
 name PARKING
interface GigabitEthernet0/1
${ACCESS('sftp-1', 20)}
interface GigabitEthernet0/2
${ACCESS('kafka-1', 20)}
interface GigabitEthernet0/3
${ACCESS('dns-1', 10)}
${[4, 5, 6, 7, 8, 9, 10, 11].map(i => `interface GigabitEthernet0/${i}\n${UNUSED}`).join('\n')}
interface GigabitEthernet0/12
 description uplink to core-sw1 Gi1/0/2
${SW_TRUNK()}
interface Vlan30
 description management
 ip address 10.40.30.11 255.255.255.0
ip default-gateway 10.40.30.1`,
    'acc-sw2': `hostname acc-sw2
${COMMON}
spanning-tree mode rapid-pvst
vlan 10
 name SERVERS
vlan 20
 name INGEST
vlan 30
 name MGMT
vlan 999
 name PARKING
interface GigabitEthernet0/1
${ACCESS('log-1', 10)}
interface GigabitEthernet0/2
${ACCESS('jump-1', 30)}
interface GigabitEthernet0/3
${ACCESS('ops-laptop', 30)}
${[4, 5, 6, 7, 8, 9, 10].map(i => `interface GigabitEthernet0/${i}\n${UNUSED}`).join('\n')}
interface GigabitEthernet0/11
 description uplink to core-sw1 Gi1/0/3 (Po1)
${SW_TRUNK()}
 channel-group 1 mode active
interface GigabitEthernet0/12
 description uplink to core-sw1 Gi1/0/4 (Po1)
${SW_TRUNK()}
 channel-group 1 mode active
interface Port-channel1
 description uplink to core-sw1
${SW_TRUNK()}
interface Vlan30
 description management
 ip address 10.40.30.12 255.255.255.0
ip default-gateway 10.40.30.1` };

  // ---------------------------------------------------------------- config model
  const newIf = (name, kind) => ({ name, desc: '', shut: kind === 'router' && isPhys(name) || name.startsWith('Vlan'), ip: null, mask: null, sec: [], dhcp: false,
    sw: kind !== 'router' && isPhys(name) || name.startsWith('Port-channel') && kind !== 'router' ? { mode: 'dynamic', access: 1, voice: null, allowed: null, native: 1, nonego: false, encap: null, ps: null, portfast: false, bpdu: false } : null,
    speed: 'auto', duplex: 'auto', mtu: 1500, ipmtu: null, mss: null, cg: null, aclIn: null, aclOut: null, nat: null, helper: [], ospf: { cost: null, hello: null, dead: null, mtuIgnore: false, net: null }, hsrp: [], cdp: true, storm: null });
  const newCfg = d => ({ hostname: d.id.toUpperCase(), pwEnc: false, enable: null, users: [], domain: null, ns: [], ssh: { ver: 1, rsa: 0, timeout: 120 }, routing: d.kind !== 'switch' ? d.kind === 'router' : false, dgw: null,
    stp: { mode: 'pvst', prio: {} }, vlans: { 1: { name: 'default' } }, intf: Object.fromEntries(d.ports.map(p => [p, newIf(p, d.kind)])), routes: [], ospf: null, bgp: null, acls: {}, nat: [], dhcpEx: [], pools: {},
    logging: { hosts: [], trap: 'debugging', src: null }, ntp: [], snmp: { comm: {}, location: null, contact: null }, banner: null, cdp: true, lldp: false, lines: { con: { sync: false, timeout: [10, 0], transport: null, login: null, acl: null, pw: null }, vty: { sync: false, timeout: [10, 0], transport: 'all', login: null, acl: null, pw: null } }, aaa: false, errRecovery: [] });

  // ---------------------------------------------------------------- the CLI grammar
  // pattern tokens: word (abbreviable), a|b=name (choice), <name>, <name...> (rest). Handlers get (P, neg, X).
  const parsePat = s => s.split(' ').map(t => { if (t.startsWith('<')) return t.endsWith('...>') ? { rest: t.slice(1, -4) } : { param: t.slice(1, -1) }; const [alts, name] = t.split('='); return { alts: alts.split('|'), name }; });
  function matchPat(pat, toks) { const P = {}; let i = 0;
    for (const e of pat) { if (e.rest) { if (i >= toks.length) return null; P[e.rest] = toks.slice(i).join(' '); i = toks.length; continue; }
      if (e.param) { if (i >= toks.length) return null; P[e.param] = toks[i++]; continue; }
      const t = (toks[i] || '').toLowerCase(); if (!t) return null; const ex = e.alts.find(a => a === t), hit = ex || (e.alts.filter(a => a.startsWith(t)).length === 1 ? e.alts.find(a => a.startsWith(t)) : null); if (!hit) return null; if (e.name) P[e.name] = hit; i++; }
    return i === toks.length ? P : null; }
  const G = {}; const def = (mode, pat, fn, o = {}) => (G[mode] = G[mode] || []).push({ pat: parsePat(pat), src: pat, fn, ...o });
  const E = msg => ({ err: msg });
  const cfgIfs = X => X.st.ctx.ifs.map(n => X.c.intf[n]);
  const aclSpec = (toks, i) => { const t = toks[i]; if (!t) return null; if (t === 'any') return [{ any: true }, i + 1]; if (t === 'host') return ip2n(toks[i + 1]) != null ? [{ ip: toks[i + 1], len: 32 }, i + 2] : null;
    if (ip2n(t) != null) { const w = toks[i + 1]; if (w && ip2n(w) != null && w2len(w) != null) return [{ ip: n2ip(netOf(t, w2len(w))), len: w2len(w), wild: w }, i + 2]; return [{ ip: t, len: 32 }, i + 1]; } return null; };
  const portSpec = (toks, i) => { const op = toks[i]; if (!['eq', 'neq', 'gt', 'lt', 'range'].includes(op)) return [null, i]; if (op === 'range') { const a = pnum(toks[i + 1]), b = pnum(toks[i + 2]); return a != null && b != null ? [{ op, a, b }, i + 3] : [undefined, i]; } const a = pnum(toks[i + 1]); return a != null ? [{ op, a }, i + 2] : [undefined, i]; };
  function parseRule(type, toks) { // toks after permit|deny
    let i = 0, r = { proto: 'ip' };
    if (type === 'standard') { const s = aclSpec(toks, 0); if (!s) return null; r.src = s[0]; i = s[1]; r.dst = { any: true }; if (toks[i] === 'log') { r.log = true; i++; } return i === toks.length ? r : null; }
    const pr = toks[i++]; if (!['ip', 'tcp', 'udp', 'icmp', 'esp', 'ahp', 'gre', 'ospf'].includes(pr)) return null; r.proto = pr;
    let s = aclSpec(toks, i); if (!s) return null; r.src = s[0]; i = s[1];
    if (pr === 'tcp' || pr === 'udp') { const [ps, j] = portSpec(toks, i); if (ps === undefined) return null; r.sport = ps; i = j; }
    s = aclSpec(toks, i); if (!s) return null; r.dst = s[0]; i = s[1];
    if (pr === 'tcp' || pr === 'udp') { const [ps, j] = portSpec(toks, i); if (ps === undefined) return null; r.dport = ps; i = j; }
    while (i < toks.length) { const t = toks[i]; if (t === 'established' && pr === 'tcp') r.est = true; else if (t === 'log') r.log = true; else if (pr === 'icmp' && ['echo', 'echo-reply', 'unreachable', 'time-exceeded', 'packet-too-big'].includes(t)) r.icmp = t; else return null; i++; }
    return r; }
  const specS = s => s.any ? 'any' : s.len === 32 ? `host ${s.ip}` : `${s.ip} ${n2ip((~len2m(s.len)) >>> 0)}`;
  const portS = p => !p ? '' : p.op === 'range' ? ` range ${PNAME[p.a] || p.a} ${PNAME[p.b] || p.b}` : ` ${p.op} ${PNAME[p.a] || p.a}`;
  const ruleS = (type, r) => type === 'standard' ? `${r.act} ${specS(r.src).replace(/^host /, '')}${r.log ? ' log' : ''}` : `${r.act} ${r.proto} ${specS(r.src)}${portS(r.sport)} ${specS(r.dst)}${portS(r.dport)}${r.est ? ' established' : ''}${r.icmp ? ' ' + r.icmp : ''}${r.log ? ' log' : ''}`;
  function addRule(acl, act, toks, seq) { const r = parseRule(acl.type, toks); if (!r) return E('% Invalid input detected'); r.act = act; r.seq = seq ?? ((acl.rules.length ? Math.max(...acl.rules.map(x => x.seq)) : 0) + 10); acl.rules = acl.rules.filter(x => x.seq !== r.seq); acl.rules.push(r); acl.rules.sort((a, b) => a.seq - b.seq); }
  const ifAll = (X, f) => { for (const i of cfgIfs(X)) { const e = f(i); if (e) return e; } };
  const needSw = X => cfgIfs(X).some(i => !i.sw) ? E(`% ${X.d.kind === 'router' ? 'Invalid input detected (this is a routed interface)' : 'Command rejected: the interface is not a switchport (use "switchport" first)'}`) : null;

  // exec / privileged
  def('exec', 'enable', X => { X.st.mode = 'priv'; });
  def('priv', 'disable', X => { X.st.mode = 'exec'; });
  def('priv', 'enable', () => {});
  def('priv', 'configure terminal', X => { X.st.mode = 'config'; X.out('Enter configuration commands, one per line.  End with CNTL/Z.'); });
  def('priv', 'configure', X => { X.st.mode = 'config'; X.out('Enter configuration commands, one per line.  End with CNTL/Z.'); });
  def('priv', 'copy running-config startup-config', X => X.save());
  def('priv', 'write memory', X => X.save()); def('priv', 'write', X => X.save());
  def('priv', 'reload', X => X.reload());
  def('priv', 'erase startup-config', X => X.erase()); def('priv', 'write erase', X => X.erase());
  def('priv', 'clear ip nat translation *', X => { X.W.natDyn = []; X.out(''); });
  def('priv', 'clear counters', X => { X.W.hits = {}; X.out('Clear "show interface" counters on all interfaces [confirm]', ''); });
  def('priv', 'clear errdisable interface <if>', (X, P) => { const n = IFN(P.if); const st = X.W.st && X.W.st.ifs[X.d.id + '|' + n]; if (st) X.W.errd[X.d.id + '|' + n] = 0; });
  def('priv', 'terminal length <n>', () => {});
  ['exec', 'priv'].forEach(m => { def(m, 'show <what...>', (X, P) => X.show(P.what)); def(m, 'ping <args...>', (X, P) => X.ping(P.args)); def(m, 'traceroute <args...>', (X, P) => X.trace(P.args)); def(m, 'exit', X => { X.st.mode = 'exec'; X.out('', `${X.c.hostname} con0 is now available`, ''); }); def(m, 'logout', X => { X.st.mode = 'exec'; }); });
  // global configuration
  const M_ = { mut: true };
  def('config', 'hostname <name>', (X, P, neg) => { if (neg) X.c.hostname = 'Router'; else { if (!/^[A-Za-z][\w-]{0,62}$/.test(P.name)) return E('% Hostname contains invalid characters'); X.c.hostname = P.name; } }, M_);
  def('config', 'interface range <list...>', (X, P) => { const ifs = expandRange(X, P.list); if (ifs.err) return ifs; X.st.mode = 'if'; X.st.ctx = { ifs }; });
  def('config', 'interface <name...>', (X, P, neg) => { const n = IFN(P.name); if (!n) return E('% Invalid input detected'); if (neg) { if (isPhys(n)) return E('% Physical interfaces cannot be removed'); delete X.c.intf[n]; X.mutated(`no interface ${n}`); return; }
    if (!X.c.intf[n]) { if (isPhys(n)) return E(`% Invalid interface: ${n} does not exist on this ${X.d.kind === 'router' ? 'router' : 'switch'}`); if (n.startsWith('Vlan') && X.d.kind === 'router') return E('% Invalid input detected'); X.c.intf[n] = newIf(n, X.d.kind); if (X.replace) X.c.intf[n].shut = false; X.mutated(`interface ${n}`); }
    else if (X.replace) X.c.intf[n].shut = false; X.st.mode = 'if'; X.st.ctx = { ifs: [n] }; });
  def('config', 'vlan <list>', (X, P, neg) => { const vs = vlist(P.list); if (!vs) return E('% Invalid VLAN list'); if (X.d.kind === 'router') return E('% Invalid input detected'); for (const v of vs) { if (neg) { if (v !== 1) delete X.c.vlans[v]; } else X.c.vlans[v] = X.c.vlans[v] || { name: 'VLAN' + String(v).padStart(4, '0') }; } X.mutated(`${neg ? 'no ' : ''}vlan ${P.list}`); if (!neg) { X.st.mode = 'vlan'; X.st.ctx = { vlans: vs }; } });
  def('config', 'router ospf <pid>', (X, P, neg) => { if (X.d.kind === 'switch') return E('% Invalid input detected (layer-2 switch)'); if (neg) { X.c.ospf = null; X.mutated('no router ospf'); return; } if (!X.c.ospf) { X.c.ospf = { pid: +P.pid, rid: null, nets: [], passive: [], passiveDefault: false, dio: false, dioAlways: false, redist: [], refbw: 100 }; X.mutated(`router ospf ${P.pid}`); } X.st.mode = 'ospf'; X.st.ctx = {}; });
  def('config', 'router bgp <asn>', (X, P, neg) => { if (X.d.kind === 'switch') return E('% Invalid input detected'); if (neg) { X.c.bgp = null; X.mutated('no router bgp'); return; } if (!X.c.bgp) { X.c.bgp = { asn: +P.asn, rid: null, nbrs: [], nets: [] }; X.mutated(`router bgp ${P.asn}`); } X.st.mode = 'bgp'; X.st.ctx = {}; });
  def('config', 'ip route <net> <mask> <rest...>', (X, P, neg) => { if (X.d.kind === 'switch') return E('% Invalid input detected (use ip default-gateway on a layer-2 switch)'); const l = mlen(P.mask); if (ip2n(P.net) == null || l == null) return E('% Inconsistent address and mask');
    const t = P.rest.split(' '); let nh = null, via = null, ad = 1, name = null; for (let i = 0; i < t.length; i++) { if (ip2n(t[i]) != null) nh = t[i]; else if (/^\d+$/.test(t[i])) ad = +t[i]; else if (t[i] === 'name') name = t[++i]; else if (IFN(t[i] + (t[i + 1] && /^[\d/]+$/.test(t[i + 1]) ? t[++i] : ''))) via = IFN(t[i - (IFN(t[i]) ? 0 : 1)] + (IFN(t[i]) ? '' : t[i])); else return E('% Invalid input detected'); }
    const net = n2ip(netOf(P.net, l)); if (net !== P.net) return E('% Inconsistent address and mask'); const r = { net, len: l, nh, via, ad, name };
    if (neg) X.c.routes = X.c.routes.filter(x => !(x.net === net && x.len === l && (nh == null || x.nh === nh))); else { X.c.routes = X.c.routes.filter(x => !(x.net === net && x.len === l && x.nh === nh && x.via === via)); X.c.routes.push(r); } }, M_);
  def('config', 'ip route <net> <mask>', (X, P, neg) => { if (!neg) return E('% Incomplete command.'); const l = mlen(P.mask); X.c.routes = X.c.routes.filter(x => !(x.net === P.net && x.len === l)); }, M_);
  def('config', 'ip routing', (X, P, neg) => { if (X.d.kind === 'switch') return E('% Invalid input detected (layer-2 switch image)'); X.c.routing = !neg; }, M_);
  def('config', 'ip default-gateway <ip>', (X, P, neg) => { if (!neg && ip2n(P.ip) == null) return E('% Invalid address'); X.c.dgw = neg ? null : P.ip; }, M_);
  def('config', 'ip default-gateway', (X, P, neg) => { if (!neg) return E('% Incomplete command.'); X.c.dgw = null; }, M_);
  def('config', 'ip domain-name <d>', (X, P, neg) => { X.c.domain = neg ? null : P.d; }, M_); def('config', 'ip domain name <d>', (X, P, neg) => { X.c.domain = neg ? null : P.d; }, M_);
  def('config', 'ip name-server <ips...>', (X, P, neg) => { const l = P.ips.split(' '); if (l.some(x => ip2n(x) == null)) return E('% Invalid address'); X.c.ns = neg ? X.c.ns.filter(x => !l.includes(x)) : [...new Set([...X.c.ns, ...l])].slice(0, 6); }, M_);
  def('config', 'ip ssh version <v>', (X, P, neg) => { X.c.ssh.ver = neg ? 1 : +P.v === 2 ? 2 : 1; }, M_);
  def('config', 'ip ssh time-out <s>', (X, P, neg) => { X.c.ssh.timeout = neg ? 120 : +P.s; }, M_);
  def('config', 'crypto key generate rsa <rest...>', (X, P) => { if (!X.c.domain) return E('% Please define a domain-name first.'); const m = +(P.rest.match(/modulus (\d+)/) || [])[1] || 1024; X.c.ssh.rsa = m; X.out(`The name for the keys will be: ${X.c.hostname}.${X.c.domain}`, `% The key modulus size is ${m} bits`, '% Generating RSA keys ...', '[OK]', `%SSH-5-ENABLED: SSH 1.99 has been enabled`); }, M_);
  def('config', 'crypto key generate rsa', (X) => { if (!X.c.domain) return E('% Please define a domain-name first.'); X.c.ssh.rsa = 1024; X.out('% The key modulus size is 1024 bits', '[OK]'); }, M_);
  def('config', 'crypto key zeroize rsa', X => { X.c.ssh.rsa = 0; X.out('% All keys will be removed.', '%SSH-5-DISABLED: SSH 1.99 has been disabled'); }, M_);
  def('config', 'enable secret <rest...>', (X, P, neg) => { if (neg) { X.c.enable = null; return; } const s = P.rest.replace(/^(0|5|8|9) /, ''); X.c.enable = { type: 'secret', v: /^(5|8|9) /.test(P.rest) ? s : type9(s) }; }, M_);
  def('config', 'enable password <rest...>', (X, P, neg) => { if (neg) { if (X.c.enable && X.c.enable.type === 'password') X.c.enable = null; return; } X.c.enable = { type: 'password', v: P.rest.replace(/^(0|7) /, ''), enc: /^7 /.test(P.rest) }; }, M_);
  def('config', 'username <u> <rest...>', (X, P, neg) => { X.c.users = X.c.users.filter(u => u.name !== P.u); if (neg) return; const t = P.rest.split(' '); let priv = 1, kind = null, v = null; for (let i = 0; i < t.length; i++) { if (t[i] === 'privilege') priv = +t[++i]; else if (t[i] === 'secret' || t[i] === 'password') { kind = t[i]; const r = t.slice(i + 1); v = /^(0|5|7|8|9)$/.test(r[0]) && r.length > 1 ? r.slice(1).join(' ') : r.join(' '); if (kind === 'secret' && !/^\$/.test(v)) v = type9(v); break; } }
    if (!kind) return E('% Incomplete command.'); X.c.users.push({ name: P.u, priv, kind, v }); }, M_);
  def('config', 'service password-encryption', (X, P, neg) => { X.c.pwEnc = !neg; }, M_);
  def('config', 'service timestamps <x...>', () => {}, M_);
  def('config', 'aaa new-model', (X, P, neg) => { X.c.aaa = !neg; }, M_);
  def('config', 'banner motd <text...>', (X, P, neg) => { if (neg) { X.c.banner = null; return; } const d = P.text[0], body = P.text.slice(1), end = body.lastIndexOf(d); X.c.banner = end >= 0 ? body.slice(0, end) : body; }, M_);
  def('config', 'banner motd', (X, P, neg) => { if (neg) X.c.banner = null; else return E('% Incomplete command.'); }, M_);
  def('config', 'line vty <a> <b>', X => { X.st.mode = 'line'; X.st.ctx = { line: 'vty' }; });
  def('config', 'line con <a>', X => { X.st.mode = 'line'; X.st.ctx = { line: 'con' }; });
  def('config', 'ntp server <ip> <x...>', (X, P, neg) => { if (ip2n(P.ip) == null) return E('% Invalid address'); X.c.ntp = X.c.ntp.filter(x => x !== P.ip); if (!neg) X.c.ntp.push(P.ip); }, M_);
  def('config', 'ntp server <ip>', (X, P, neg) => { if (ip2n(P.ip) == null) return E('% Invalid address'); X.c.ntp = X.c.ntp.filter(x => x !== P.ip); if (!neg) X.c.ntp.push(P.ip); }, M_);
  def('config', 'logging host <ip>', (X, P, neg) => { if (ip2n(P.ip) == null) return E('% Invalid address'); X.c.logging.hosts = X.c.logging.hosts.filter(x => x !== P.ip); if (!neg) X.c.logging.hosts.push(P.ip); }, M_);
  def('config', 'logging trap <lvl>', (X, P, neg) => { const L = ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging']; const l = /^\d$/.test(P.lvl) ? L[+P.lvl] : L.find(x => x.startsWith(P.lvl)); if (!l) return E('% Invalid level'); X.c.logging.trap = neg ? 'informational' : l; }, M_);
  def('config', 'logging source-interface <if...>', (X, P, neg) => { X.c.logging.src = neg ? null : IFN(P.if); }, M_);
  def('config', 'logging <ip>', (X, P, neg) => { if (ip2n(P.ip) == null) return E('% Invalid input detected'); X.c.logging.hosts = X.c.logging.hosts.filter(x => x !== P.ip); if (!neg) X.c.logging.hosts.push(P.ip); }, M_);
  def('config', 'snmp-server community <c> <rest...>', (X, P, neg) => { if (neg) { delete X.c.snmp.comm[P.c]; return; } const t = P.rest.split(' '); X.c.snmp.comm[P.c] = { rw: /^rw$/i.test(t[0]), acl: t.find((x, i) => i > 0 || !/^r[ow]$/i.test(x)) || null }; }, M_);
  def('config', 'snmp-server community <c>', (X, P, neg) => { if (neg) delete X.c.snmp.comm[P.c]; else X.c.snmp.comm[P.c] = { rw: false, acl: null }; }, M_);
  def('config', 'snmp-server location <t...>', (X, P, neg) => { X.c.snmp.location = neg ? null : P.t; }, M_);
  def('config', 'snmp-server contact <t...>', (X, P, neg) => { X.c.snmp.contact = neg ? null : P.t; }, M_);
  def('config', 'cdp run', (X, P, neg) => { X.c.cdp = !neg; }, M_); def('config', 'lldp run', (X, P, neg) => { X.c.lldp = !neg; }, M_);
  def('config', 'spanning-tree mode <m>', (X, P, neg) => { if (X.d.kind === 'router') return E('% Invalid input detected'); const m = ['pvst', 'rapid-pvst', 'mst'].find(x => x.startsWith(P.m)); if (!m) return E('% Invalid input detected'); X.c.stp.mode = neg ? 'pvst' : m; }, M_);
  def('config', 'spanning-tree vlan <list> priority <p>', (X, P, neg) => { const vs = vlist(P.list); if (!vs || +P.p % 4096) return E('% Bridge Priority must be in increments of 4096'); vs.forEach(v => { if (neg) delete X.c.stp.prio[v]; else X.c.stp.prio[v] = +P.p; }); }, M_);
  def('config', 'spanning-tree vlan <list> root primary', (X, P, neg) => { const vs = vlist(P.list); vs.forEach(v => { if (neg) delete X.c.stp.prio[v]; else X.c.stp.prio[v] = 24576; }); }, M_);
  def('config', 'ip access-list standard|extended=type <name>', (X, P, neg) => { if (neg) { delete X.c.acls[P.name]; X.mutated(`no ip access-list ${P.name}`); return; } if (!X.c.acls[P.name]) { X.c.acls[P.name] = { type: P.type, rules: [] }; X.mutated(`ip access-list ${P.type} ${P.name}`); } else if (X.c.acls[P.name].type !== P.type) return E(`% ${P.name} is a${X.c.acls[P.name].type === 'extended' ? 'n extended' : ' standard'} access list`); X.st.mode = 'acl'; X.st.ctx = { acl: P.name }; });
  def('config', 'access-list <num> permit|deny=act <rest...>', (X, P) => { const n = +P.num; if (!(n >= 1 && n <= 199 || n >= 1300 && n <= 2699)) return E('% Invalid access list number'); const type = n < 100 || n >= 1300 && n < 2000 ? 'standard' : 'extended'; const a = X.c.acls[P.num] = X.c.acls[P.num] || { type, rules: [] }; return addRule(a, P.act, P.rest.split(' ')); }, M_);
  def('config', 'access-list <num>', (X, P, neg) => { if (!neg) return E('% Incomplete command.'); delete X.c.acls[P.num]; }, M_);
  def('config', 'ip nat inside source list <acl> interface <rest...>', (X, P, neg) => { const t = P.rest.split(' '), ov = t[t.length - 1] === 'overload'; const n = IFN(t.filter(x => x !== 'overload').join('')); if (!n) return E('% Invalid interface');
    X.c.nat = X.c.nat.filter(r => !(r.kind === 'list' && r.acl === P.acl)); if (!neg) X.c.nat.push({ kind: 'list', acl: P.acl, intf: n, overload: ov }); }, M_);
  def('config', 'ip nat inside source static tcp|udp=proto <l> <lp> <g> <rest...>', (X, P, neg) => { const t = P.rest.split(' '), gp = pnum(t[0]); if (ip2n(P.l) == null || pnum(P.lp) == null || gp == null) return E('% Invalid input detected'); const g = ip2n(P.g) != null ? P.g : null, intf = g ? null : IFN(P.g);
    X.c.nat = X.c.nat.filter(r => !(r.kind === 'static' && r.proto === P.proto && (r.g || r.intf) === (g || intf) && r.gp === gp)); if (!neg) X.c.nat.push({ kind: 'static', proto: P.proto, l: P.l, lp: pnum(P.lp), g, intf, gp, ext: t.includes('extendable') }); }, M_);
  def('config', 'ip nat inside source static <l> <g>', (X, P, neg) => { if (ip2n(P.l) == null || ip2n(P.g) == null) return E('% Invalid input detected'); X.c.nat = X.c.nat.filter(r => !(r.kind === 'static' && !r.proto && r.g === P.g)); if (!neg) X.c.nat.push({ kind: 'static', proto: null, l: P.l, g: P.g }); }, M_);
  def('config', 'ip dhcp excluded-address <a> <b>', (X, P, neg) => { X.c.dhcpEx = X.c.dhcpEx.filter(e => !(e[0] === P.a && e[1] === P.b)); if (!neg) X.c.dhcpEx.push([P.a, P.b]); }, M_);
  def('config', 'ip dhcp excluded-address <a>', (X, P, neg) => { X.c.dhcpEx = X.c.dhcpEx.filter(e => !(e[0] === P.a && e[1] === P.a)); if (!neg) X.c.dhcpEx.push([P.a, P.a]); }, M_);
  def('config', 'ip dhcp pool <name>', (X, P, neg) => { if (neg) { delete X.c.pools[P.name]; X.mutated(`no ip dhcp pool ${P.name}`); return; } if (!X.c.pools[P.name]) { X.c.pools[P.name] = { net: null, len: null, gw: null, dns: [], domain: null, lease: [1, 0, 0] }; X.mutated(`ip dhcp pool ${P.name}`); } X.st.mode = 'dhcp'; X.st.ctx = { pool: P.name }; });
  def('config', 'errdisable recovery cause <c>', (X, P, neg) => { X.c.errRecovery = X.c.errRecovery.filter(x => x !== P.c); if (!neg) X.c.errRecovery.push(P.c); }, M_);
  def('config', 'errdisable recovery interval <s>', () => {}, M_);
  def('config', 'vtp mode <m>', () => {}, M_); def('config', 'port-channel load-balance <m>', () => {}, M_);
  // interface
  const IM = { mut: true };
  def('if', 'description <t...>', (X, P, neg) => ifAll(X, i => { i.desc = neg ? '' : P.t.slice(0, 240); }), IM);
  def('if', 'description', (X, P, neg) => ifAll(X, i => { if (!neg) return E('% Incomplete command.'); i.desc = ''; }), IM);
  def('if', 'shutdown', (X, P, neg) => ifAll(X, i => { i.shut = !neg; if (i.shut) delete X.W.errd[X.d.id + '|' + i.name]; }), IM);
  def('if', 'ip address dhcp', (X, P, neg) => ifAll(X, i => { if (i.sw) return E('% IP addresses may not be configured on L2 links.'); i.dhcp = !neg; if (!neg) { i.ip = null; i.mask = null; } }), IM);
  def('if', 'ip address <ip> <mask> secondary', (X, P, neg) => ifAll(X, i => { if (i.sw) return E('% IP addresses may not be configured on L2 links.'); if (neg) i.sec = i.sec.filter(s => s.ip !== P.ip); else { const l = mlen(P.mask); if (ip2n(P.ip) == null || l == null) return E('% Bad mask'); i.sec.push({ ip: P.ip, mask: P.mask }); } }), IM);
  def('if', 'ip address <ip> <mask>', (X, P, neg) => { if (X.st.ctx.ifs.length > 1 && !neg) return E('% Cannot assign one address to a range of interfaces'); return ifAll(X, i => { if (i.sw) return E('% IP addresses may not be configured on L2 links.'); if (neg) { i.ip = null; i.mask = null; return; } const l = mlen(P.mask); if (ip2n(P.ip) == null) return E('% Invalid address'); if (l == null) return E(`% Bad mask 0x${(ip2n(P.mask) || 0).toString(16).toUpperCase()} for address ${P.ip}`);
      if (l < 31 && (ip2n(P.ip) === netOf(P.ip, l) || ip2n(P.ip) === ((netOf(P.ip, l) | ~len2m(l)) >>> 0))) return E(`% Bad mask /${l} for address ${P.ip}`);
      for (const o of Object.values(X.c.intf)) if (o !== i && o.ip && (inNet(P.ip, o.ip, Math.min(l, mlen(o.mask))) )) return E(`% ${n2ip(netOf(P.ip, l))} overlaps with ${o.name}`);
      i.ip = P.ip; i.mask = P.mask; i.dhcp = false; }); }, IM);
  def('if', 'ip address', (X, P, neg) => ifAll(X, i => { if (!neg) return E('% Incomplete command.'); i.ip = null; i.mask = null; i.sec = []; i.dhcp = false; }), IM);
  def('if', 'switchport', (X, P, neg) => { if (X.d.kind === 'router') return E('% Invalid input detected'); if (X.d.kind === 'switch' && neg) return E('% Layer-2 switch: all physical ports are switchports'); return ifAll(X, i => { if (neg) { i.sw = null; } else if (!i.sw) { i.sw = newIf('Gi0/0', 'switch').sw; i.ip = null; i.mask = null; } }); }, IM);
  def('if', 'switchport mode access|trunk|dynamic=m <x...>', (X, P, neg) => needSw(X) || ifAll(X, i => { i.sw.mode = neg ? 'dynamic' : P.m; }), IM);
  def('if', 'switchport mode access|trunk=m', (X, P, neg) => needSw(X) || ifAll(X, i => { if (P.m === 'trunk' && X.d.kind === 'l3switch' && !i.sw.encap && !neg) return E('% Command rejected: an interface whose trunk encapsulation is "Auto" can not be configured to "trunk" mode.'); i.sw.mode = neg ? 'dynamic' : P.m; }), IM);
  def('if', 'switchport trunk encapsulation <e>', (X, P, neg) => needSw(X) || ifAll(X, i => { i.sw.encap = neg ? null : 'dot1q'; }), IM);
  def('if', 'switchport nonegotiate', (X, P, neg) => needSw(X) || ifAll(X, i => { i.sw.nonego = !neg; }), IM);
  def('if', 'switchport access vlan <v>', (X, P, neg) => needSw(X) || ifAll(X, i => { const v = +P.v; if (!(v >= 1 && v <= 4094)) return E('% Invalid VLAN'); i.sw.access = neg ? 1 : v; if (!neg && !X.c.vlans[v]) { X.c.vlans[v] = { name: 'VLAN' + String(v).padStart(4, '0') }; X.out(`% Access VLAN does not exist. Creating vlan ${v}`); } }), IM);
  def('if', 'switchport voice vlan <v>', (X, P, neg) => needSw(X) || ifAll(X, i => { i.sw.voice = neg ? null : +P.v; }), IM);
  def('if', 'switchport trunk native vlan <v>', (X, P, neg) => needSw(X) || ifAll(X, i => { i.sw.native = neg ? 1 : +P.v; }), IM);
  def('if', 'switchport trunk allowed vlan <rest...>', (X, P, neg) => needSw(X) || ifAll(X, i => { const t = P.rest.split(' '), cur = i.sw.allowed == null ? vlist('1-4094') : i.sw.allowed;
    if (neg) { i.sw.allowed = null; return; } if (t[0] === 'all') { i.sw.allowed = null; return; } if (t[0] === 'none') { i.sw.allowed = []; return; }
    if (t[0] === 'add' || t[0] === 'remove' || t[0] === 'except') { const vs = vlist(t[1]); if (!vs) return E('% Invalid VLAN list'); if (t[0] === 'add') i.sw.allowed = [...new Set([...cur, ...vs])].sort((a, b) => a - b); else if (t[0] === 'remove') i.sw.allowed = cur.filter(v => !vs.includes(v)); else i.sw.allowed = vlist('1-4094').filter(v => !vs.includes(v)); if (i.sw.allowed.length === 4094) i.sw.allowed = null; return; }
    const vs = vlist(t[0]); if (!vs || t.length > 1) return E('% Invalid VLAN list'); i.sw.allowed = vs; }), IM);
  def('if', 'switchport port-security', (X, P, neg) => needSw(X) || ifAll(X, i => { if (!neg && i.sw.mode !== 'access') return E('% Command rejected: ' + i.name + ' is a dynamic port.'); if (neg) i.sw.ps = null; else { i.sw.ps = i.sw.ps || { max: 1, viol: 'shutdown', sticky: false, macs: [] }; delete i.sw.ps.off; } }), IM);
  def('if', 'switchport port-security maximum <n>', (X, P, neg) => needSw(X) || ifAll(X, i => { i.sw.ps = i.sw.ps || { max: 1, viol: 'shutdown', sticky: false, macs: [], off: true }; i.sw.ps.max = neg ? 1 : Math.max(1, Math.min(4096, +P.n)); }), IM);
  def('if', 'switchport port-security violation protect|restrict|shutdown=v', (X, P, neg) => needSw(X) || ifAll(X, i => { i.sw.ps = i.sw.ps || { max: 1, viol: 'shutdown', sticky: false, macs: [], off: true }; i.sw.ps.viol = neg ? 'shutdown' : P.v; }), IM);
  def('if', 'switchport port-security mac-address sticky', (X, P, neg) => needSw(X) || ifAll(X, i => { i.sw.ps = i.sw.ps || { max: 1, viol: 'shutdown', sticky: false, macs: [], off: true }; i.sw.ps.sticky = !neg; }), IM);
  def('if', 'spanning-tree portfast <x...>', (X, P, neg) => needSw(X) || ifAll(X, i => { i.sw.portfast = neg ? false : P.x.split(' ')[0] === 'trunk' ? 'trunk' : true; }), IM);
  def('if', 'spanning-tree portfast', (X, P, neg) => needSw(X) || ifAll(X, i => { i.sw.portfast = !neg; }), IM);
  def('if', 'spanning-tree bpduguard enable|disable=v', (X, P, neg) => needSw(X) || ifAll(X, i => { i.sw.bpdu = !neg && P.v === 'enable'; }), IM);
  def('if', 'spanning-tree bpduguard', (X, P, neg) => needSw(X) || ifAll(X, i => { if (!neg) return E('% Incomplete command.'); i.sw.bpdu = false; }), IM);
  def('if', 'speed <s>', (X, P, neg) => ifAll(X, i => { if (!neg && !['10', '100', '1000', 'auto'].includes(P.s)) return E('% Invalid input detected'); i.speed = neg ? 'auto' : P.s; }), IM);
  def('if', 'duplex half|full|auto=d', (X, P, neg) => ifAll(X, i => { i.duplex = neg ? 'auto' : P.d; }), IM);
  def('if', 'mtu <n>', (X, P, neg) => ifAll(X, i => { const n = +P.n; if (!neg && !(n >= 576 && n <= 9216)) return E('% Invalid input detected (range 576-9216)'); i.mtu = neg ? 1500 : n; }), IM);
  def('if', 'ip mtu <n>', (X, P, neg) => ifAll(X, i => { if (i.sw) return E('% Invalid input detected'); i.ipmtu = neg ? null : +P.n; }), IM);
  def('if', 'ip tcp adjust-mss <n>', (X, P, neg) => ifAll(X, i => { const n = +P.n; if (!neg && !(n >= 500 && n <= 1460)) return E('% Invalid input detected (range 500-1460)'); i.mss = neg ? null : n; }), IM);
  def('if', 'channel-group <n> mode active|passive|on|desirable|auto=m', (X, P, neg) => needSw(X) || ifAll(X, i => { if (neg) { i.cg = null; return; } const po = 'Port-channel' + P.n; i.cg = { id: +P.n, mode: P.m }; if (!X.c.intf[po]) { X.c.intf[po] = newIf(po, X.d.kind); X.c.intf[po].sw = clone(i.sw); X.out(`Creating a port-channel interface Port-channel ${P.n}`); } }), IM);
  def('if', 'channel-group', (X, P, neg) => ifAll(X, i => { if (!neg) return E('% Incomplete command.'); i.cg = null; }), IM);
  def('if', 'ip access-group <acl> in|out=dir', (X, P, neg) => ifAll(X, i => { if (i.sw) return E('% Access lists on switchports are not modelled here; apply it to the SVI'); i[P.dir === 'in' ? 'aclIn' : 'aclOut'] = neg ? null : P.acl; }), IM);
  def('if', 'ip nat inside|outside=side', (X, P, neg) => ifAll(X, i => { if (X.d.kind !== 'router') return E('% NAT is not supported on this platform'); i.nat = neg ? null : P.side; }), IM);
  def('if', 'ip helper-address <ip>', (X, P, neg) => ifAll(X, i => { i.helper = i.helper.filter(h => h !== P.ip); if (!neg) i.helper.push(P.ip); }), IM);
  def('if', 'ip ospf cost <n>', (X, P, neg) => ifAll(X, i => { i.ospf.cost = neg ? null : +P.n; }), IM);
  def('if', 'ip ospf hello-interval <n>', (X, P, neg) => ifAll(X, i => { i.ospf.hello = neg ? null : +P.n; }), IM);
  def('if', 'ip ospf dead-interval <n>', (X, P, neg) => ifAll(X, i => { i.ospf.dead = neg ? null : +P.n; }), IM);
  def('if', 'ip ospf mtu-ignore', (X, P, neg) => ifAll(X, i => { i.ospf.mtuIgnore = !neg; }), IM);
  def('if', 'ip ospf network point-to-point|broadcast=t', (X, P, neg) => ifAll(X, i => { i.ospf.net = neg ? null : P.t; }), IM);
  def('if', 'standby <g> ip <vip>', (X, P, neg) => ifAll(X, i => { const g = +P.g; i.hsrp = i.hsrp.filter(h => h.g !== g || !neg); if (neg) return; let h = i.hsrp.find(x => x.g === g); if (!h) i.hsrp.push(h = { g, vip: null, prio: 100, preempt: false }); h.vip = P.vip; }), IM);
  def('if', 'standby <g> priority <p>', (X, P, neg) => ifAll(X, i => { const h = i.hsrp.find(x => x.g === +P.g) || (i.hsrp.push({ g: +P.g, vip: null, prio: 100, preempt: false }), i.hsrp[i.hsrp.length - 1]); h.prio = neg ? 100 : +P.p; }), IM);
  def('if', 'standby <g> preempt', (X, P, neg) => ifAll(X, i => { const h = i.hsrp.find(x => x.g === +P.g) || (i.hsrp.push({ g: +P.g, vip: null, prio: 100, preempt: false }), i.hsrp[i.hsrp.length - 1]); h.preempt = !neg; }), IM);
  def('if', 'storm-control broadcast level <l>', (X, P, neg) => ifAll(X, i => { i.storm = neg ? null : +P.l; }), IM);
  def('if', 'cdp enable', (X, P, neg) => ifAll(X, i => { i.cdp = !neg; }), IM);
  def('if', 'load-interval <n>', () => {}, IM); def('if', 'negotiation auto', () => {}, IM);
  // vlan
  def('vlan', 'name <n>', (X, P, neg) => { X.st.ctx.vlans.forEach(v => { if (X.c.vlans[v]) X.c.vlans[v].name = neg ? 'VLAN' + String(v).padStart(4, '0') : P.n.slice(0, 32); }); }, M_);
  def('vlan', 'state active|suspend=s', (X, P) => { X.st.ctx.vlans.forEach(v => { if (X.c.vlans[v]) X.c.vlans[v].suspend = P.s === 'suspend'; }); }, M_);
  // ospf
  const OS = X => X.c.ospf;
  def('ospf', 'network <ip> <wild> area <a>', (X, P, neg) => { const l = w2len(P.wild); if (ip2n(P.ip) == null || l == null) return E('% Invalid input detected'); const net = n2ip(netOf(P.ip, l)); OS(X).nets = OS(X).nets.filter(n => !(n.net === net && n.len === l)); if (!neg) OS(X).nets.push({ net, len: l, area: P.a }); }, M_);
  def('ospf', 'router-id <ip>', (X, P, neg) => { OS(X).rid = neg ? null : P.ip; X.out('% OSPF: Reload or use "clear ip ospf process" command, for this to take effect'); }, M_);
  def('ospf', 'passive-interface default', (X, P, neg) => { OS(X).passiveDefault = !neg; OS(X).passive = []; }, M_);
  def('ospf', 'passive-interface <if...>', (X, P, neg) => { const n = IFN(P.if); if (!n) return E('% Invalid interface'); if (OS(X).passiveDefault) { OS(X).active = (OS(X).active || []).filter(x => x !== n); if (neg) OS(X).active.push(n); return; } OS(X).passive = OS(X).passive.filter(x => x !== n); if (!neg) OS(X).passive.push(n); }, M_);
  def('ospf', 'default-information originate <x...>', (X, P, neg) => { OS(X).dio = !neg; OS(X).dioAlways = !neg && /always/.test(P.x); }, M_);
  def('ospf', 'default-information originate', (X, P, neg) => { OS(X).dio = !neg; OS(X).dioAlways = false; }, M_);
  def('ospf', 'redistribute static|connected=k <x...>', (X, P, neg) => { OS(X).redist = OS(X).redist.filter(r => r !== P.k); if (!neg) OS(X).redist.push(P.k); }, M_);
  def('ospf', 'redistribute static|connected=k', (X, P, neg) => { OS(X).redist = OS(X).redist.filter(r => r !== P.k); if (!neg) OS(X).redist.push(P.k); }, M_);
  def('ospf', 'auto-cost reference-bandwidth <n>', (X, P, neg) => { OS(X).refbw = neg ? 100 : +P.n; }, M_);
  def('ospf', 'log-adjacency-changes <x...>', () => {}, M_); def('ospf', 'log-adjacency-changes', () => {}, M_);
  // bgp
  def('bgp', 'neighbor <ip> remote-as <as>', (X, P, neg) => { const B = X.c.bgp; B.nbrs = B.nbrs.filter(n => n.ip !== P.ip); if (!neg) B.nbrs.push({ ip: P.ip, ras: +P.as, desc: null, shut: false }); }, M_);
  def('bgp', 'neighbor <ip> description <t...>', (X, P, neg) => { const n = X.c.bgp.nbrs.find(x => x.ip === P.ip); if (!n) return E('% Specify remote-as or peer-group commands first'); n.desc = neg ? null : P.t; }, M_);
  def('bgp', 'neighbor <ip> shutdown', (X, P, neg) => { const n = X.c.bgp.nbrs.find(x => x.ip === P.ip); if (!n) return E('% Specify remote-as or peer-group commands first'); n.shut = !neg; }, M_);
  def('bgp', 'network <ip> mask <m>', (X, P, neg) => { const B = X.c.bgp; B.nets = B.nets.filter(n => !(n.net === P.ip && n.mask === P.m)); if (!neg) B.nets.push({ net: P.ip, mask: P.m }); }, M_);
  def('bgp', 'bgp router-id <ip>', (X, P, neg) => { X.c.bgp.rid = neg ? null : P.ip; }, M_);
  def('bgp', 'bgp log-neighbor-changes', () => {}, M_);
  // acl
  const AC = X => X.c.acls[X.st.ctx.acl];
  def('acl', '<seq> permit|deny=act <rest...>', (X, P) => { if (!/^\d+$/.test(P.seq)) return E('% Invalid input detected'); return addRule(AC(X), P.act, P.rest.split(' '), +P.seq); }, M_);
  def('acl', 'permit|deny=act <rest...>', (X, P) => addRule(AC(X), P.act, P.rest.split(' ')), M_);
  def('acl', 'remark <t...>', (X, P) => { AC(X).remark = P.t; }, M_);
  def('acl', '<seq>', (X, P, neg) => { if (!neg || !/^\d+$/.test(P.seq)) return E('% Invalid input detected'); AC(X).rules = AC(X).rules.filter(r => r.seq !== +P.seq); }, M_);
  // dhcp pool
  const PL = X => X.c.pools[X.st.ctx.pool];
  def('dhcp', 'network <ip> <mask>', (X, P, neg) => { const l = P.mask.startsWith('/') ? +P.mask.slice(1) : mlen(P.mask); if (l == null) return E('% Invalid mask'); PL(X).net = neg ? null : n2ip(netOf(P.ip, l)); PL(X).len = neg ? null : l; }, M_);
  def('dhcp', 'default-router <ip>', (X, P, neg) => { PL(X).gw = neg ? null : P.ip; }, M_);
  def('dhcp', 'dns-server <ips...>', (X, P, neg) => { PL(X).dns = neg ? [] : P.ips.split(' '); }, M_);
  def('dhcp', 'domain-name <d>', (X, P, neg) => { PL(X).domain = neg ? null : P.d; }, M_);
  def('dhcp', 'lease <rest...>', (X, P, neg) => { const t = P.rest.split(' '); PL(X).lease = neg ? [1, 0, 0] : t[0] === 'infinite' ? 'infinite' : [+t[0] || 0, +t[1] || 0, +t[2] || 0]; }, M_);
  // line
  const LN = X => X.c.lines[X.st.ctx.line];
  def('line', 'transport input <t...>', (X, P, neg) => { const t = P.t.split(' '); if (t.some(x => !['ssh', 'telnet', 'all', 'none'].includes(x))) return E('% Invalid input detected'); LN(X).transport = neg ? 'all' : t.includes('all') || t.includes('ssh') && t.includes('telnet') ? 'all' : t[0]; }, M_);
  def('line', 'login local', (X, P, neg) => { LN(X).login = neg ? null : 'local'; }, M_);
  def('line', 'login', (X, P, neg) => { LN(X).login = neg ? null : 'line'; }, M_);
  def('line', 'password <p...>', (X, P, neg) => { LN(X).pw = neg ? null : P.p.replace(/^(0|7) /, ''); }, M_);
  def('line', 'access-class <acl> in', (X, P, neg) => { LN(X).acl = neg ? null : P.acl; }, M_);
  def('line', 'exec-timeout <m> <s>', (X, P, neg) => { LN(X).timeout = neg ? [10, 0] : [+P.m, +P.s]; }, M_);
  def('line', 'exec-timeout <m>', (X, P, neg) => { LN(X).timeout = neg ? [10, 0] : [+P.m, 0]; }, M_);
  def('line', 'logging synchronous', (X, P, neg) => { LN(X).sync = !neg; }, M_);
  def('line', 'privilege level <n>', () => {}, M_);
  function expandRange(X, s) { const out = []; for (const part of s.split(',')) { const p = part.trim().replace(/\s*-\s*/, '-'); const m = p.match(/^([a-zA-Z-]+\s*[\d/]*\/)(\d+)-(?:[a-zA-Z-]+\s*[\d/]*\/)?(\d+)$/); if (m) { for (let i = +m[2]; i <= +m[3]; i++) { const n = IFN(m[1] + i); if (!n || !X.c.intf[n]) return E(`% Invalid interface range ${p}`); out.push(n); } } else { const n = IFN(p); if (!n || !X.c.intf[n]) return E(`% Invalid interface ${p}`); out.push(n); } } return out; }
  const PROMPT = { exec: '>', priv: '#', config: '(config)#', if: '(config-if)#', vlan: '(config-vlan)#', ospf: '(config-router)#', bgp: '(config-router)#', acl: '(config-acl)#', dhcp: '(dhcp-config)#', line: '(config-line)#' };
  const prompt = (W, id) => { const st = W.cli[id]; let p = PROMPT[st.mode]; if (st.mode === 'if' && st.ctx.ifs.length > 1) p = '(config-if-range)#'; if (st.mode === 'acl') p = W.devs[id].cfg.acls[st.ctx.acl]?.type === 'standard' ? '(config-std-nacl)#' : '(config-ext-nacl)#'; return W.devs[id].cfg.hostname + p; };
  const SUB = ['if', 'vlan', 'ospf', 'bgp', 'acl', 'dhcp', 'line'];

  // ---------------------------------------------------------------- the world
  let W = null, saveT = null, booting = false;
  const D = id => W.devs[id];
  function factory(d) { return { id: d.id, kind: d.kind, role: d.role, ports: d.ports, mac: d.mac, cfg: newCfg(d) }; }
  function build() {
    const w = { v: 1, devs: {}, hosts: clone(HOSTS0), startup: {}, repo: {}, approved: {}, cli: {}, leases: {}, natDyn: [], hits: {}, errd: {}, dlog: {}, collector: 'change', pendingBk: {}, lastOk: {} };
    W = w; booting = true;
    for (const d of DEVS) { w.devs[d.id] = factory(d); applyText(d.id, BASE[d.id], { replace: true, quiet: true }); w.startup[d.id] = clone(w.devs[d.id].cfg); w.repo[d.id] = [{ v: 1, t: 'Dec 01 09:00', who: 'netops (baseline)', msg: 'Baseline after the Colo-2 build', cfg: clone(w.devs[d.id].cfg) }]; w.approved[d.id] = 1; w.cli[d.id] = { mode: 'exec', ctx: {}, out: [`${w.devs[d.id].cfg.hostname} con0 is now available`, '', 'Press RETURN to get started.', ''], hist: [] }; w.dlog[d.id] = []; }
    booting = false; return w;
  }
  function getW() {
    const M = SIM() && SIM().M; if (!M) return W || build();
    if (M.dev && M.dev === W) return W;
    W = null; let saved = null; if (!M.scen) try { saved = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) {}
    if (saved && saved.v === 1) { W = Object.assign(build(), saved, { cli: null }); W.cli = {}; for (const id in W.devs) W.cli[id] = { mode: 'exec', ctx: {}, out: [`${W.devs[id].cfg.hostname} con0 is now available`, ''], hist: [] }; }
    else W = build();
    M.dev = W; Object.defineProperty(M, 'dev', { value: W, enumerable: false, writable: true, configurable: true }); syncKestrel(); W.dirty = true; return W; }
  const persist = () => { const M = SIM() && SIM().M; if (!M || M.scen || typeof localStorage === 'undefined') return; clearTimeout(saveT); saveT = setTimeout(() => { try { const { cli, st, dirty, ...rest } = W; localStorage.setItem(LS, JSON.stringify({ ...rest, natDyn: [], hits: {} })); } catch (e) {} }, 400); };
  function resetLab() { try { localStorage.removeItem(LS); } catch (e) {} const M = SIM().M; W = null; M.dev = null; getW(); dlog('wan-r1', '%SYS-5-CONFIG_I: lab reset to the baseline'); SIM().emit(); }
  const stamp = () => `Dec 28 ${SIM() ? SIM().now() : '09:00'}`;
  function dlog(id, msg) { const L = W.dlog[id] = W.dlog[id] || []; L.push(`*${stamp()}: ${msg}`); if (L.length > 200) L.shift(); }
  const kif = () => W.devs['wan-r1'].cfg.intf['GigabitEthernet0/2'];
  function syncKestrel() { const M = SIM() && SIM().M; if (!M || !M.net || !W) return; const i = kif(); if (i) { i.mtu = M.net.mtu; i.mss = M.net.mss || null; } }

  // ---------------------------------------------------------------- applying config text
  function run(id, line, X0) {
    const d = D(id), st = W.cli[id], c = d.cfg; let raw = line.replace(/\s+$/, ''); const outL = [];
    const X = X0 || { W, d, c, st, out: (...l) => outL.push(...l), mutated: () => {}, save: () => saveCfg(id, X.out), reload: () => reloadDev(id, X.out), erase: () => { W.startup[id] = null; X.out('Erasing the nvram filesystem will remove all configuration files! Continue? [confirm]', '[OK]', 'Erase of nvram: complete'); }, show: w => show(id, w, X.out), ping: a => ping(id, a, X.out), trace: a => trace(id, a, X.out) };
    X.d = d; X.c = c; X.st = st;
    let toks = raw.trim().split(/\s+/).filter(Boolean); if (!toks.length || toks[0].startsWith('!')) return { out: outL };
    if (raw.trim() === 'end' || raw.trim() === '^Z') { if (st.mode !== 'exec' && st.mode !== 'priv') { st.mode = 'priv'; st.ctx = {}; X.out(`%SYS-5-CONFIG_I: Configured from console by netops on vty0`); } return { out: outL }; }
    if (toks[0] === 'exit' && st.mode !== 'exec' && st.mode !== 'priv') { st.mode = SUB.includes(st.mode) ? 'config' : 'priv'; st.ctx = {}; return { out: outL }; }
    if (toks[0] === 'do' && st.mode !== 'exec' && st.mode !== 'priv') { const save = st.mode, ctx = st.ctx; st.mode = 'priv'; const r = run(id, toks.slice(1).join(' '), X); st.mode = save; st.ctx = ctx; return r; }
    if (toks[toks.length - 1] === '?' || raw.endsWith('?')) { help(id, toks.filter(t => t !== '?').join(' '), X.out); return { out: outL }; }
    let neg = false; if (toks[0] === 'no' && !['exec', 'priv'].includes(st.mode)) { neg = true; toks = toks.slice(1); }
    let modes = [st.mode]; if (SUB.includes(st.mode)) modes.push('config'); // IOS falls back to global config commands from sub-modes
    for (const mode of modes) { for (const g of G[mode] || []) { const P = matchPat(g.pat, toks); if (!P) continue;
      if (mode === 'config' && st.mode !== 'config') { st.mode = 'config'; st.ctx = {}; }
      const r = g.fn(X, P, neg); if (r && r.err) { X.out(r.err); return { out: outL, err: r.err }; } return { out: outL, mut: !!g.mut || ['config', ...SUB].includes(mode) && /^(interface|vlan|router|ip access-list|ip dhcp pool)/.test(g.src) && neg }; } }
    if (neg && !X._retry) { for (const pad of [['0'], ['0', '0']]) { X._retry = true; const r = run(id, 'no ' + [...toks, ...pad].join(' '), X); X._retry = false; if (!r.err) return r; outL.length = 0; } }
    const bad = `% Invalid input detected at '^' marker.`; X.out(`  ${' '.repeat(Math.min(raw.length, prompt(W, id).length + 2))}^`, bad); return { out: outL, err: bad };
  }
  function applyText(id, text, o = {}) { // run a block of config lines in configuration mode
    const st = W.cli[id] || (W.cli[id] = { mode: 'priv', ctx: {}, out: [], hist: [] }), save = { mode: st.mode, ctx: st.ctx }; st.mode = 'config'; st.ctx = {}; const out = [], errs = [];
    const X = { W, out: (...l) => out.push(...l), mutated: () => {}, replace: !!o.replace, save: () => {}, reload: () => {}, erase: () => {}, show: () => {}, ping: () => {}, trace: () => {} };
    for (const line of String(text).split(/\r?\n/)) { const rk = line.match(/^! crypto key: RSA (\d+) bits/); if (rk) { D(id).cfg.ssh.rsa = +rk[1]; continue; } if (/^\s*(end|!.*)?\s*$/.test(line) && !/^\s*end\s*$/.test(line)) continue; if (/^\s*end\s*$/.test(line)) break; if (/^\s*(Building configuration|Current configuration|version |boot|no aaa new-model$)/.test(line)) continue;
      const indented = /^\s/.test(line); if (!indented && SUB.includes(st.mode) && !/^\s*(exit)/.test(line)) { st.mode = 'config'; st.ctx = {}; }
      const r = run(id, line.trim(), X); if (r.err) errs.push(`${line.trim()}  → ${r.err}`); }
    st.mode = o.keepMode ? st.mode : save.mode === 'exec' ? 'priv' : save.mode; st.ctx = o.keepMode ? st.ctx : save.ctx; if (!o.keepMode && !['exec', 'priv'].includes(st.mode)) { st.mode = 'priv'; st.ctx = {}; }
    if (!o.quiet) W.dirty = true; return { out, errs };
  }
  // the one door for every configuration change: graded, logged, backed up, persisted
  function mutate(id, label, fn, o = {}) {
    const S = SIM(), h0 = health(), pre = render(id), aclBefore = aclApplied(), k0 = kif() && [kif().mtu, kif().mss];
    const res = fn(); W.dirty = true;
    if (id === 'wan-r1' && kif()) { const M = S.M; M.net.mtu = kif().mtu; M.net.mss = kif().mss || 0; }
    const post = render(id); if (pre === post && !o.always) { compute(); return { ...res, changed: false }; }
    compute(); const h1 = health(); let gid = o.gid || (h1 > h0 ? 'net:good' : h1 < h0 ? 'net:bad' : 'net:other');
    if (kif() && k0 && id === 'wan-r1') { if (kif().mss !== k0[1] && kif().mss) gid = 'net:mss'; else if (kif().mtu !== k0[0]) gid = kif().mtu > 1500 ? 'net:mtu' : 'net:mtu-ok'; }
    if (aclApplied() < aclBefore && !o.gid) gid = 'net:acldrop';
    dlog(id, `%SYS-5-CONFIG_I: Configured from ${S.M.actor ? 'agent ' + S.M.actor : 'console'} by ${S.M.actor ? 'netops-bot' : 'netops'} on vty0 (${label.slice(0, 80)})`);
    S.record(gid, `${D(id).cfg.hostname}: ${label}`); S.log('net', gid === 'net:bad' ? 'warn' : 'info', `${D(id).cfg.hostname}: ${label}`);
    if (W.collector === 'change') W.pendingBk[id] = { at: S.M.t, msg: label, who: S.M.actor ? `agent: ${S.M.actor}` : 'you' };
    persist(); return { ...res, changed: true, gid };
  }
  const aclApplied = () => Object.values(W.devs).reduce((a, d) => a + Object.values(d.cfg.intf).filter(i => i.aclIn || i.aclOut).length + (d.cfg.lines.vty.acl ? 1 : 0), 0);
  function backup(id, msg, who) { const L = W.repo[id], last = L[L.length - 1]; if (last && render(id, last.cfg) === render(id)) return null; const v = (last ? last.v : 0) + 1; L.push({ v, t: stamp(), who: who || 'collector', msg: msg || 'scheduled backup', cfg: clone(D(id).cfg) }); if (L.length > 60) L.splice(1, 1); persist(); return v; }
  function saveCfg(id, out) { W.startup[id] = clone(D(id).cfg); out && out('Building configuration...', '[OK]'); dlog(id, '%SYS-5-CONFIG_NV: Non-volatile store written'); persist(); W.dirty = true; }
  function reloadDev(id, out) { const st = W.startup[id]; out && out('Proceed with reload? [confirm]', '', '%SYS-5-RELOAD: Reload requested by netops on vty0.'); D(id).cfg = st ? clone(st) : factory(DEVS.find(d => d.id === id)).cfg; W.cli[id].mode = 'exec'; W.cli[id].ctx = {}; dlog(id, '%SYS-5-RESTART: System restarted'); W.dirty = true; if (id === 'wan-r1') { const M = SIM().M; M.net.mtu = kif().mtu; M.net.mss = kif().mss || 0; } }

  // ---------------------------------------------------------------- rendering a running-config
  function render(id, cfgIn) {
    if (id === 'wan-r1' && !cfgIn) syncKestrel();
    const d = D(id), c = cfgIn || d.cfg, L = [], ifOrder = n => [/^Loop/, /^Tun/, /^(Gig|Fast|Ten)/, /^Port/, /^Vlan/].findIndex(r => r.test(n)) * 1e6 + (n.match(/\d+/g) || []).reduce((a, x) => a * 100 + +x, 0);
    L.push('!', `hostname ${c.hostname}`, '!');
    if (c.pwEnc) L.push('service password-encryption');
    if (c.enable) L.push(c.enable.type === 'secret' ? `enable secret 9 ${c.enable.v}` : `enable password ${c.pwEnc ? '7 ' + type7(c.enable.v) : c.enable.v}`);
    c.users.forEach(u => L.push(`username ${u.name} privilege ${u.priv} ${u.kind} ${u.kind === 'secret' ? '9 ' + u.v : c.pwEnc ? '7 ' + type7(u.v) : u.v}`));
    if (c.aaa) L.push('aaa new-model'); L.push('!');
    if (c.routing && d.kind === 'l3switch') L.push('ip routing');
    if (c.domain) L.push(`ip domain-name ${c.domain}`); if (c.ns.length) L.push(`ip name-server ${c.ns.join(' ')}`);
    c.dhcpEx.forEach(e => L.push(`ip dhcp excluded-address ${e[0]}${e[1] !== e[0] ? ' ' + e[1] : ''}`));
    Object.entries(c.pools).forEach(([n, p]) => { L.push(`ip dhcp pool ${n}`); if (p.net) L.push(` network ${p.net} ${n2ip(len2m(p.len))}`); if (p.gw) L.push(` default-router ${p.gw}`); if (p.dns.length) L.push(` dns-server ${p.dns.join(' ')}`); if (p.domain) L.push(` domain-name ${p.domain}`); if (p.lease === 'infinite') L.push(' lease infinite'); else if (p.lease.join() !== '1,0,0') L.push(` lease ${p.lease.join(' ').replace(/( 0)+$/, '')}`); });
    if (c.ssh.ver === 2) L.push('ip ssh version 2'); if (c.ssh.timeout !== 120) L.push(`ip ssh time-out ${c.ssh.timeout}`); if (c.ssh.rsa) L.push(`! crypto key: RSA ${c.ssh.rsa} bits (${c.hostname}.${c.domain || 'no-domain'})`);
    if (!c.cdp) L.push('no cdp run'); if (c.lldp) L.push('lldp run');
    if (d.kind !== 'router') { L.push(`spanning-tree mode ${c.stp.mode}`); const byP = {}; Object.entries(c.stp.prio).forEach(([v, p]) => (byP[p] = byP[p] || []).push(+v)); Object.entries(byP).forEach(([p, vs]) => L.push(`spanning-tree vlan ${vstr(vs)} priority ${p}`)); }
    c.errRecovery.forEach(x => L.push(`errdisable recovery cause ${x}`)); L.push('!');
    if (d.kind !== 'router') { Object.keys(c.vlans).map(Number).filter(v => v !== 1).sort((a, b) => a - b).forEach(v => { L.push(`vlan ${v}`, ` name ${c.vlans[v].name}`); if (c.vlans[v].suspend) L.push(' state suspend'); }); L.push('!'); }
    Object.values(c.intf).sort((a, b) => ifOrder(a.name) - ifOrder(b.name)).forEach(i => {
      L.push(`interface ${i.name}`); if (i.desc) L.push(` description ${i.desc}`);
      if (i.sw) { const s = i.sw; if (s.encap) L.push(` switchport trunk encapsulation ${s.encap}`); if (s.mode === 'access' || s.access !== 1) L.push(` switchport access vlan ${s.access}`); if (s.native !== 1) L.push(` switchport trunk native vlan ${s.native}`); if (s.allowed) L.push(` switchport trunk allowed vlan ${vstr(s.allowed)}`); if (s.mode !== 'dynamic') L.push(` switchport mode ${s.mode}`); if (s.nonego) L.push(' switchport nonegotiate'); if (s.voice) L.push(` switchport voice vlan ${s.voice}`);
        if (s.ps) { if (s.ps.max !== 1) L.push(` switchport port-security maximum ${s.ps.max}`); if (s.ps.viol !== 'shutdown') L.push(` switchport port-security violation ${s.ps.viol}`); if (s.ps.sticky) L.push(' switchport port-security mac-address sticky'); if (!s.ps.off) L.push(' switchport port-security'); }
        if (s.portfast) L.push(` spanning-tree portfast${s.portfast === 'trunk' ? ' trunk' : ''}`); if (s.bpdu) L.push(' spanning-tree bpduguard enable'); }
      else if (d.kind !== 'router' && isPhys(i.name)) L.push(' no switchport');
      if (i.ip) L.push(` ip address ${i.ip} ${i.mask}`); i.sec.forEach(s => L.push(` ip address ${s.ip} ${s.mask} secondary`)); if (i.dhcp) L.push(' ip address dhcp'); if (!i.ip && !i.dhcp && !i.sw && !i.name.startsWith('Loop')) L.push(' no ip address');
      i.helper.forEach(h => L.push(` ip helper-address ${h}`)); if (i.aclIn) L.push(` ip access-group ${i.aclIn} in`); if (i.aclOut) L.push(` ip access-group ${i.aclOut} out`); if (i.nat) L.push(` ip nat ${i.nat}`);
      if (i.mtu !== 1500) L.push(` mtu ${i.mtu}`); if (i.ipmtu) L.push(` ip mtu ${i.ipmtu}`); if (i.mss) L.push(` ip tcp adjust-mss ${i.mss}`);
      if (i.ospf.cost) L.push(` ip ospf cost ${i.ospf.cost}`); if (i.ospf.hello) L.push(` ip ospf hello-interval ${i.ospf.hello}`); if (i.ospf.dead) L.push(` ip ospf dead-interval ${i.ospf.dead}`); if (i.ospf.mtuIgnore) L.push(' ip ospf mtu-ignore'); if (i.ospf.net) L.push(` ip ospf network ${i.ospf.net}`);
      i.hsrp.forEach(h => { if (h.vip) L.push(` standby ${h.g} ip ${h.vip}`); if (h.prio !== 100) L.push(` standby ${h.g} priority ${h.prio}`); if (h.preempt) L.push(` standby ${h.g} preempt`); });
      if (i.storm != null) L.push(` storm-control broadcast level ${i.storm}`); if (!i.cdp) L.push(' no cdp enable');
      if (i.speed !== 'auto') L.push(` speed ${i.speed}`); if (i.duplex !== 'auto') L.push(` duplex ${i.duplex}`); if (i.cg) L.push(` channel-group ${i.cg.id} mode ${i.cg.mode}`);
      if (i.shut) L.push(' shutdown'); L.push('!'); });
    if (c.ospf) { const o = c.ospf; L.push(`router ospf ${o.pid}`); if (o.rid) L.push(` router-id ${o.rid}`); if (o.refbw !== 100) L.push(` auto-cost reference-bandwidth ${o.refbw}`); o.redist.forEach(r => L.push(` redistribute ${r} subnets`)); if (o.passiveDefault) { L.push(' passive-interface default'); (o.active || []).forEach(p => L.push(` no passive-interface ${p}`)); } o.passive.forEach(p => L.push(` passive-interface ${p}`)); o.nets.forEach(n => L.push(` network ${n.net} ${n2ip((~len2m(n.len)) >>> 0)} area ${n.area}`)); if (o.dio) L.push(` default-information originate${o.dioAlways ? ' always' : ''}`); L.push('!'); }
    if (c.bgp) { const b = c.bgp; L.push(`router bgp ${b.asn}`); if (b.rid) L.push(` bgp router-id ${b.rid}`); L.push(' bgp log-neighbor-changes'); b.nets.forEach(n => L.push(` network ${n.net} mask ${n.mask}`)); b.nbrs.forEach(n => { L.push(` neighbor ${n.ip} remote-as ${n.ras}`); if (n.desc) L.push(` neighbor ${n.ip} description ${n.desc}`); if (n.shut) L.push(` neighbor ${n.ip} shutdown`); }); L.push('!'); }
    c.nat.forEach(r => L.push(r.kind === 'list' ? `ip nat inside source list ${r.acl} interface ${r.intf}${r.overload ? ' overload' : ''}` : r.proto ? `ip nat inside source static ${r.proto} ${r.l} ${r.lp} ${r.g || r.intf} ${r.gp}${r.ext ? ' extendable' : ''}` : `ip nat inside source static ${r.l} ${r.g}`));
    c.routes.forEach(r => L.push(`ip route ${r.net} ${n2ip(len2m(r.len))}${r.via ? ' ' + r.via : ''}${r.nh ? ' ' + r.nh : ''}${r.ad !== 1 ? ' ' + r.ad : ''}${r.name ? ' name ' + r.name : ''}`));
    if (c.dgw) L.push(`ip default-gateway ${c.dgw}`); L.push('!');
    Object.entries(c.acls).forEach(([n, a]) => { if (/^\d+$/.test(n)) a.rules.forEach(r => L.push(`access-list ${n} ${ruleS(a.type, r)}`)); else { L.push(`ip access-list ${a.type} ${n}`); if (a.remark) L.push(` remark ${a.remark}`); a.rules.forEach(r => L.push(` ${r.seq} ${ruleS(a.type, r)}`)); } }); L.push('!');
    if (c.logging.trap !== 'debugging') L.push(`logging trap ${c.logging.trap}`); if (c.logging.src) L.push(`logging source-interface ${c.logging.src}`); c.logging.hosts.forEach(h => L.push(`logging host ${h}`));
    Object.entries(c.snmp.comm).forEach(([k, v]) => L.push(`snmp-server community ${k} ${v.rw ? 'RW' : 'RO'}${v.acl ? ' ' + v.acl : ''}`)); if (c.snmp.location) L.push(`snmp-server location ${c.snmp.location}`); if (c.snmp.contact) L.push(`snmp-server contact ${c.snmp.contact}`);
    c.ntp.forEach(n => L.push(`ntp server ${n}`)); L.push('!');
    if (c.banner != null) L.push(`banner motd ^${c.banner}^`); L.push('!');
    for (const [k, nm] of [['con', 'line con 0'], ['vty', 'line vty 0 4']]) { const l = c.lines[k]; L.push(nm); if (l.acl) L.push(` access-class ${l.acl} in`); if (l.timeout.join() !== '10,0') L.push(` exec-timeout ${l.timeout.join(' ')}`); if (l.pw) L.push(` password ${c.pwEnc ? '7 ' + type7(l.pw) : l.pw}`); if (l.sync) L.push(' logging synchronous'); if (l.login) L.push(l.login === 'local' ? ' login local' : ' login'); if (k === 'vty' && l.transport !== 'all' || k === 'con' && l.transport) L.push(` transport input ${l.transport}`); }
    L.push('!', 'end'); return L.join('\n');
  }
  // line diff (LCS)
  function diff(a, b) { const A = a.split('\n'), B = b.split('\n'), n = A.length, m = B.length, T = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i][j] = A[i] === B[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
    const out = []; let i = 0, j = 0; while (i < n && j < m) { if (A[i] === B[j]) { out.push([' ', A[i]]); i++; j++; } else if (T[i + 1][j] >= T[i][j + 1]) out.push(['-', A[i++]]); else out.push(['+', B[j++]]); } while (i < n) out.push(['-', A[i++]]); while (j < m) out.push(['+', B[j++]]); return out; }
  // context lines for a changed line: the enclosing block header
  function hunks(a, b) { const d = diff(a, b); let hdr = null; const out = []; d.forEach(([k, l], idx) => { if (!/^ /.test(l) && l !== '!') hdr = l; if (k !== ' ') { if (hdr && /^ /.test(l) && (!out.length || out[out.length - 1][2] !== hdr)) out.push([' ', hdr, hdr]); out.push([k, l, hdr]); } }); return out.map(([k, l]) => [k, l]); }

  // ---------------------------------------------------------------- computing the network from the configs
  const UF = () => { const p = {}; const f = x => (p[x] = p[x] ?? x) === x ? x : (p[x] = f(p[x])); return { f, u: (a, b) => { p[f(a)] = f(b); } }; };
  function peerOf(ep) { for (const [a, b] of LINKS) { if (a === ep) return b; if (b === ep) return a; } return null; }
  function ifStatus(st, d, n) { return st.ifs[d + '|' + n]; }
  function compute() {
    syncKestrel(); const st = { ifs: {}, seg: null, segOf: {}, owners: {}, ospf: [], rib: {}, bundles: {}, stp: {}, dup: [], issues: [], leases: {} }; const errd = W.errd;
    const phys = (ep) => { if (ep.startsWith('H:') || ep.startsWith('X:')) return { up: !(ep.startsWith('H:') && W.hosts[ep.slice(2)]?.down), host: true }; const [d, n] = ep.split('|'); const i = D(d).cfg.intf[n]; return { up: !i.shut && !errd[ep], i, d }; };
    // layer 1: link state, speed and duplex
    for (const d of Object.values(W.devs)) for (const i of Object.values(d.cfg.intf)) { const ep = d.id + '|' + i.name; const s = { admin: !i.shut, line: false, proto: false, why: null, speed: null, duplex: null };
      if (isPhys(i.name)) { const pe = peerOf(ep); if (i.shut) s.why = 'administratively down'; else if (errd[ep]) s.why = 'err-disabled (' + errd[ep] + ')'; else if (!pe) s.why = 'notconnect'; else { const P = phys(pe); if (!P.up) s.why = 'notconnect (far end down)'; else { const ps = P.i ? P.i.speed : 'auto', pd = P.i ? P.i.duplex : 'auto';
          if (i.speed !== 'auto' && ps !== 'auto' && i.speed !== ps) s.why = `notconnect (speed ${i.speed} vs ${ps})`; else { s.line = s.proto = true; s.speed = i.speed !== 'auto' ? i.speed : ps !== 'auto' ? ps : '1000'; s.duplex = i.duplex !== 'auto' ? i.duplex : pd !== 'auto' ? (pd === 'full' && i.speed === 'auto' && ps !== 'auto' ? 'half' : pd) : 'full'; const pdu = pd !== 'auto' ? pd : i.duplex !== 'auto' && P.i && P.i.speed !== 'auto' ? 'half' : s.duplex; if (P.i && pdu !== s.duplex) s.errs = 'duplex mismatch: late collisions, CRC errors'; } } } }
      else if (i.name.startsWith('Loop')) { s.line = s.proto = !i.shut; } st.ifs[ep] = s; }
    // bpduguard: a portfast edge port that hears a switch goes err-disabled
    for (const [a, b] of LINKS) for (const [x, y] of [[a, b], [b, a]]) { if (x.startsWith('H:') || x.startsWith('X:') || y.startsWith('H:') || y.startsWith('X:')) continue; const [d, n] = x.split('|'), i = D(d).cfg.intf[n]; const [d2, n2] = y.split('|'), j = D(d2).cfg.intf[n2]; if (i.sw && i.sw.bpdu && st.ifs[x].line && j.sw && st.ifs[y].line) { errd[x] = 'bpduguard'; st.ifs[x].line = st.ifs[x].proto = false; st.ifs[x].why = 'err-disabled (bpduguard)'; dlogOnce(d, `%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port ${n} with BPDU Guard enabled. Disabling port.`); } }
    // etherchannel
    const cgOk = (m1, m2) => m1 === 'on' ? m2 === 'on' : m1 === 'active' ? ['active', 'passive'].includes(m2) : m1 === 'passive' ? m2 === 'active' : m1 === 'desirable' ? ['desirable', 'auto'].includes(m2) : m1 === 'auto' ? m2 === 'desirable' : false;
    for (const d of Object.values(W.devs)) for (const i of Object.values(d.cfg.intf)) { if (!i.cg) continue; const ep = d.id + '|' + i.name, s = st.ifs[ep], po = 'Port-channel' + i.cg.id; const B = st.bundles[d.id + '|' + po] = st.bundles[d.id + '|' + po] || { dev: d.id, po, members: [], up: false, proto: ['active', 'passive'].includes(i.cg.mode) ? 'LACP' : i.cg.mode === 'on' ? '-' : 'PAgP' };
      let flag = 'D'; if (s.line) { const pe = peerOf(ep), P = pe && !pe.startsWith('H:') && !pe.startsWith('X:') ? phys(pe) : null; if (P && P.i.cg && cgOk(i.cg.mode, P.i.cg.mode)) flag = 'P'; else { flag = P && P.i.cg && ['on'].includes(i.cg.mode) !== ['on'].includes(P.i.cg.mode) ? 's' : 'I'; s.bundle = flag; if (flag === 's' || flag === 'I') { s.proto = flag !== 's'; s.why = flag === 's' ? 'suspended: channel mode mismatch' : 'stand-alone (no LACP partner)'; if (flag === 's') s.line = false; } } } B.members.push([i.name, flag]); if (flag === 'P') B.up = true; s.member = flag; }
    for (const B of Object.values(st.bundles)) { const i = D(B.dev).cfg.intf[B.po]; if (!i) continue; st.ifs[B.dev + '|' + B.po] = { admin: !i.shut, line: B.up && !i.shut, proto: B.up && !i.shut, why: i.shut ? 'administratively down' : B.up ? null : 'no member ports bundled', speed: '2000', duplex: 'full' }; }
    for (const d of Object.values(W.devs)) for (const i of Object.values(d.cfg.intf)) if (i.name.startsWith('Port-channel') && !st.ifs[d.id + '|' + i.name]) st.ifs[d.id + '|' + i.name] = { admin: !i.shut, line: false, proto: false, why: 'no member ports' };
    // layer 2: bridge VLANs across switches
    const uf = UF(); const swNode = (d, v) => `${d}|v${v}`;
    const l2view = (d, i) => { // what a forwarding port carries: {access:v} | {trunk:[vlans], native} | {l3:ep}
      const c = D(d).cfg, s = i.sw; if (!s) return { l3: d + '|' + i.name }; const mode = s.mode === 'dynamic' ? 'access' : s.mode, vl = v => c.vlans[v] && !c.vlans[v].suspend;
      if (mode === 'access') return vl(s.access) ? { access: s.access } : { inactive: true, why: `access VLAN ${s.access} does not exist` };
      const al = (s.allowed == null ? Object.keys(c.vlans).map(Number) : s.allowed).filter(vl); return { trunk: al, native: s.native }; };
    const carrier = ep => { if (ep.startsWith('H:') || ep.startsWith('X:')) return { l3: ep }; const [d, n] = ep.split('|'), i = D(d).cfg.intf[n], s = st.ifs[ep]; if (!s.line) return null; if (i.cg && s.member === 'P') { const po = D(d).cfg.intf['Port-channel' + i.cg.id]; return po ? { ...l2view(d, po), po: d + '|Port-channel' + i.cg.id } : null; } if (i.cg && s.member === 's') return null; return l2view(d, i); };
    const attach = (ep, cv) => cv.l3 ? cv.l3 : cv.access ? swNode(ep.split('|')[0], cv.access) : null;
    const seenPo = new Set(), trunkInfo = {};
    for (const [a, b] of LINKS) { const ca = carrier(a), cb = carrier(b); if (!ca || !cb) continue; if (ca.inactive || cb.inactive) { (ca.inactive ? st.ifs[a] : st.ifs[b]).why = (ca.inactive || cb.inactive) && (ca.why || cb.why); continue; }
      const key = ca.po && cb.po ? [ca.po, cb.po].sort().join('~') : null; if (key) { if (seenPo.has(key)) continue; seenPo.add(key); }
      const da = a.split('|')[0], db = b.split('|')[0];
      if (ca.trunk && cb.trunk) { const both = ca.trunk.filter(v => cb.trunk.includes(v)); both.forEach(v => uf.u(swNode(da, v), swNode(db, v))); if (ca.native !== cb.native) { dlogOnce(da, `%CDP-4-NATIVE_VLAN_MISMATCH: Native VLAN mismatch discovered on ${a.split('|')[1]} (${ca.native}), with ${db} ${b.split('|')[1]} (${cb.native}).`); } trunkInfo[ca.po || a] = { allowed: ca.trunk, active: both }; trunkInfo[cb.po || b] = { allowed: cb.trunk, active: both }; continue; }
      if (ca.trunk || cb.trunk) { const [t, o, dt, eo] = ca.trunk ? [ca, cb, da, b] : [cb, ca, db, a]; const ot = attach(eo, o); if (ot && t.trunk.includes(t.native)) uf.u(swNode(dt, t.native), ot); dlogOnce(dt, `%DTP-5-TRUNKPORTON / mode mismatch: ${ca.trunk ? a : b} is a trunk, far end is not`); trunkInfo[(ca.trunk ? ca.po || a : cb.po || b)] = { allowed: t.trunk, active: [t.native], mismatch: true }; continue; }
      const x = attach(a, ca), y = attach(b, cb); if (x && y) uf.u(x, y); }
    // L3 endpoints: SVIs join their VLAN if the VLAN has an up port on that switch (autostate)
    const vlanUp = {}; for (const [a, b] of LINKS) for (const ep of [a, b]) { if (ep.startsWith('H:') || ep.startsWith('X:')) continue; const cv = carrier(ep); if (!cv) continue; const d = ep.split('|')[0]; (cv.trunk || (cv.access ? [cv.access] : [])).forEach(v => vlanUp[d + '|' + v] = true); }
    for (const d of Object.values(W.devs)) for (const i of Object.values(d.cfg.intf)) { if (!i.name.startsWith('Vlan')) continue; const v = +i.name.slice(4), ep = d.id + '|' + i.name, up = !i.shut && d.cfg.vlans[v] && vlanUp[d.id + '|' + v]; st.ifs[ep] = { admin: !i.shut, line: !!up, proto: !!up, why: i.shut ? 'administratively down' : !d.cfg.vlans[v] ? `VLAN ${v} does not exist` : !up ? `no up port carries VLAN ${v}` : null }; if (up) uf.u(ep, swNode(d.id, v)); }
    // address owners per segment
    const owners = {}; const own = (ep, ip, len, what) => { const sg = uf.f(ep); (owners[sg] = owners[sg] || []).push({ ep, ip, len, what }); st.segOf[ep] = sg; };
    for (const d of Object.values(W.devs)) for (const i of Object.values(d.cfg.intf)) { const ep = d.id + '|' + i.name, s = st.ifs[ep]; st.segOf[ep] = uf.f(ep); if (!s || !s.proto || i.sw) continue; if (i.ip) own(ep, i.ip, mlen(i.mask), 'intf'); i.sec.forEach(x => own(ep, x.ip, mlen(x.mask), 'secondary')); i.hsrp.forEach(h => h.vip && own(ep, h.vip, mlen(i.mask), 'hsrp')); }
    own('X:isp', EXT.isp.ip, 30, 'ext'); own('X:kes', EXT.kes.ip, 30, 'ext');
    // DHCP: clients ask in their segment; a pool on the gateway SVI or a relay (ip helper-address) answers
    for (const [h, H] of Object.entries(W.hosts)) { const ep = 'H:' + h, pe = peerOf(ep); if (!pe) continue; st.segOf[ep] = uf.f(ep); if (!H.dhcp) continue; const sg = uf.f(ep); let got = null, why = 'no DHCP server or relay answered in this VLAN';
      for (const o of owners[sg] || []) { if (o.ep.startsWith('X:') || o.ep.startsWith('H:')) continue; const [dd, n] = o.ep.split('|'), dev = D(dd), i = dev.cfg.intf[n]; const servers = [dev, ...i.helper.map(hp => Object.values(W.devs).find(x => Object.values(x.cfg.intf).some(j => j.ip === hp)))].filter(Boolean);
        for (const sv of servers) { const pool = Object.entries(sv.cfg.pools).find(([, p]) => p.net && inNet(o.ip, p.net, p.len)); if (pool) { const p = pool[1]; got = leaseFor(h, sv, p, sg, owners); if (!got) why = `pool ${pool[0]} on ${sv.cfg.hostname} is exhausted`; else got.server = sv.cfg.hostname + (sv !== dev ? ' (relayed by ' + dev.cfg.hostname + ')' : ''); break; } } if (got) break; }
      st.leases[h] = got ? got : { ip: '169.254.' + (h.length * 7 % 250) + '.' + (h.length * 13 % 250), len: 16, gw: null, dns: null, apipa: true, why }; }
    for (const [h, H] of Object.entries(W.hosts)) { const ep = 'H:' + h, pe = peerOf(ep); if (!pe) continue; const ph = phys(pe); const L = H.dhcp ? st.leases[h] : H; if (ph.up && st.ifs[pe] && st.ifs[pe].line && L.ip) own(ep, L.ip, L.len, 'host'); }
    // duplicate addresses
    for (const [sg, os] of Object.entries(owners)) { const by = {}; os.forEach(o => (by[o.ip] = by[o.ip] || []).push(o)); Object.entries(by).forEach(([ip, l]) => { const real = l.filter(o => o.what !== 'hsrp'); if (real.length > 1) { st.dup.push({ ip, eps: real.map(o => o.ep) }); real.forEach(o => { if (!o.ep.startsWith('H:')) dlogOnce(o.ep.split('|')[0], `%IP-4-DUPADDR: Duplicate address ${ip} on ${o.ep.split('|')[1]}, sourced by ${macOf(real.find(x => x !== o).ep)}`); }); } }); }
    st.owners = owners; st.seg = uf;
    st.trunk = trunkInfo;
    // routing: connected, static, OSPF, BGP
    for (const d of Object.values(W.devs)) st.rib[d.id] = ribBase(d, st);
    ospf(st); bgp(st);
    for (const d of Object.values(W.devs)) st.rib[d.id].sort((a, b) => b.len - a.len || a.ad - b.ad);
    stp(st); W.st = st; W.dirty = false; return st;
  }
  function dlogOnce(id, msg) { const k = id + msg; W._once = W._once || {}; if (W._once[k]) return; W._once[k] = 1; dlog(id, msg); }
  const macOf = ep => ep.startsWith('H:') ? '0050.56' + hash(ep).slice(0, 2).padStart(2, '0') + '.' + hash(ep).slice(2, 6).padStart(4, '0') : (D(ep.split('|')[0]) ? D(ep.split('|')[0]).mac + hash(ep).slice(0, 2).padStart(2, '0') : '0000.0000.0000');
  function leaseFor(h, sv, p, sg, owners) { if (W.leases[h] && inNet(W.leases[h], p.net, p.len)) return { ip: W.leases[h], len: p.len, gw: p.gw, dns: p.dns[0], server: '' }; const used = new Set((owners[sg] || []).map(o => o.ip)); Object.entries(W.leases).forEach(([k, v]) => k !== h && used.add(v)); const ex = sv.cfg.dhcpEx.map(([a, b]) => [ip2n(a), ip2n(b)]); const base = ip2n(p.net), size = 2 ** (32 - p.len);
    for (let n = base + 1; n < base + size - 1; n++) { if (ex.some(([a, b]) => n >= a && n <= b) || used.has(n2ip(n)) || n2ip(n) === p.gw) continue; W.leases[h] = n2ip(n); return { ip: n2ip(n), len: p.len, gw: p.gw, dns: p.dns[0], server: '' }; } return null; }
  function ribBase(d, st) { const R = [], c = d.cfg, routes = d.kind === 'switch' || d.kind === 'l3switch' && !c.routing;
    for (const i of Object.values(c.intf)) { const s = st.ifs[d.id + '|' + i.name]; if (!s || !s.proto || i.sw) continue; for (const a of [i.ip && { ip: i.ip, mask: i.mask }, ...i.sec].filter(Boolean)) { const l = mlen(a.mask); R.push({ code: 'C', net: n2ip(netOf(a.ip, l)), len: l, ad: 0, out: i.name }); if (l < 32) R.push({ code: 'L', net: a.ip, len: 32, ad: 0, out: i.name }); } }
    if (routes) return R; // a layer-2 switch (or ip routing off) only knows its connected subnets and its default gateway
    for (const r of c.routes) { let out = r.via, nhOk = true; if (r.nh) { const cn = R.find(x => x.code === 'C' && inNet(r.nh, x.net, x.len)); if (!cn) { const rec = R.find(x => x.code === 'S' && inNet(r.nh, x.net, x.len)); nhOk = !!rec; if (rec) out = rec.out; } else out = out || cn.out; } else if (r.via) nhOk = !!st.ifs[d.id + '|' + r.via]?.proto;
      if (nhOk) R.push({ code: r.net === '0.0.0.0' && r.len === 0 ? 'S*' : 'S', net: r.net, len: r.len, ad: r.ad, nh: r.nh, out, metric: 0 }); }
    return R; }
  function ospfIfs(d, st) { const o = d.cfg.ospf; if (!o) return []; const out = []; for (const i of Object.values(d.cfg.intf)) { if (!i.ip || i.sw) continue; const s = st.ifs[d.id + '|' + i.name]; const n = o.nets.find(n => inNet(i.ip, n.net, n.len)); if (!n) continue; const passive = o.passiveDefault ? !(o.active || []).includes(i.name) : o.passive.includes(i.name) || i.name.startsWith('Loop'); out.push({ i, up: s && s.proto, area: n.area, passive, hello: i.ospf.hello || 10, dead: i.ospf.dead || (i.ospf.hello ? i.ospf.hello * 4 : 40), mtu: i.ipmtu || i.mtu, cost: i.ospf.cost || Math.max(1, Math.round(o.refbw / (i.name.startsWith('Loop') ? 8000 : 1000))) }); } return out; }
  const rid = d => { const o = d.cfg.ospf; if (o && o.rid) return o.rid; const l = Object.values(d.cfg.intf).filter(i => i.name.startsWith('Loop') && i.ip).map(i => i.ip); const all = l.length ? l : Object.values(d.cfg.intf).filter(i => i.ip).map(i => i.ip); return all.sort((a, b) => ip2n(b) - ip2n(a))[0] || '0.0.0.0'; };
  function ospf(st) {
    const R = Object.values(W.devs).filter(d => d.cfg.ospf && (d.kind === 'router' || d.cfg.routing)), IF = Object.fromEntries(R.map(d => [d.id, ospfIfs(d, st)])), adj = [];
    for (let a = 0; a < R.length; a++) for (let b = a + 1; b < R.length; b++) for (const x of IF[R[a].id]) for (const y of IF[R[b].id]) {
      if (!x.up || !y.up || x.passive || y.passive) continue; if (st.segOf[R[a].id + '|' + x.i.name] !== st.segOf[R[b].id + '|' + y.i.name]) continue; if (!inNet(y.i.ip, x.i.ip, mlen(x.i.mask))) continue;
      let state = 'FULL', why = null; if (x.area !== y.area) { state = null; why = `area mismatch (${x.area} vs ${y.area})`; } else if (x.hello !== y.hello || x.dead !== y.dead) { state = null; why = `hello/dead mismatch (${x.hello}/${x.dead} vs ${y.hello}/${y.dead})`; } else if (x.mtu !== y.mtu && !x.i.ospf.mtuIgnore && !y.i.ospf.mtuIgnore) { state = 'EXSTART'; why = `MTU mismatch (${x.mtu} vs ${y.mtu}): database description packets rejected`; }
      adj.push({ a: R[a].id, ai: x.i.name, aip: x.i.ip, b: R[b].id, bi: y.i.name, bip: y.i.ip, state, why, costA: x.cost, costB: y.cost });
      const prev = W.lastOk['ospf|' + R[a].id + '|' + x.i.name]; if (prev !== state) { W.lastOk['ospf|' + R[a].id + '|' + x.i.name] = state; if (prev !== undefined) { dlog(R[a].id, `%OSPF-5-ADJCHG: Process ${R[a].cfg.ospf.pid}, Nbr ${rid(R[b])} on ${x.i.name} from ${prev || 'DOWN'} to ${state || 'DOWN'}${why ? ', ' + why : ''}`); dlog(R[b].id, `%OSPF-5-ADJCHG: Process ${R[b].cfg.ospf.pid}, Nbr ${rid(R[a])} on ${y.i.name} from ${prev || 'DOWN'} to ${state || 'DOWN'}${why ? ', ' + why : ''}`); } } }
    st.ospf = adj; st.ospfIfs = IF;
    // LSAs: each router's OSPF-enabled prefixes (intra-area), redistributed statics and connecteds (E2), default
    const ads = {}; for (const d of R) { const A = ads[d.id] = []; IF[d.id].filter(x => x.up).forEach(x => A.push({ net: n2ip(netOf(x.i.ip, mlen(x.i.mask))), len: mlen(x.i.mask), cost: x.cost, code: 'O' }));
      const rb = st.rib[d.id]; if (d.cfg.ospf.redist.includes('static')) rb.filter(r => r.code === 'S' && r.len > 0).forEach(r => A.push({ net: r.net, len: r.len, cost: 20, code: 'O E2' })); if (d.cfg.ospf.redist.includes('connected')) rb.filter(r => r.code === 'C').forEach(r => A.push({ net: r.net, len: r.len, cost: 20, code: 'O E2' }));
      if (d.cfg.ospf.dio && (d.cfg.ospf.dioAlways || rb.some(r => r.len === 0 && r.code !== 'O'))) A.push({ net: '0.0.0.0', len: 0, cost: 1, code: 'O*E2' }); }
    for (const d of R) { const dist = { [d.id]: 0 }, first = {}, q = [d.id], done = new Set(); while (q.length) { q.sort((a, b) => dist[a] - dist[b]); const u = q.shift(); if (done.has(u)) continue; done.add(u);
        for (const e of adj.filter(e => e.state === 'FULL' && (e.a === u || e.b === u))) { const [v, cost, nh, out] = e.a === u ? [e.b, e.costA, e.bip, e.ai] : [e.a, e.costB, e.aip, e.bi]; const nd = dist[u] + cost; if (dist[v] == null || nd < dist[v]) { dist[v] = nd; first[v] = u === d.id ? { nh, out } : first[u]; q.push(v); } } }
      const rb = st.rib[d.id]; for (const [v, dd] of Object.entries(dist)) { if (v === d.id) continue; for (const a of ads[v]) { if (rb.some(r => r.net === a.net && r.len === a.len && r.ad < 110)) continue; const metric = a.code === 'O' ? dd + a.cost : a.cost, ex = rb.find(r => r.net === a.net && r.len === a.len && r.ad === 110);
        if (ex && ex.metric <= metric) continue; if (ex) rb.splice(rb.indexOf(ex), 1); rb.push({ code: a.code, net: a.net, len: a.len, ad: 110, metric, nh: first[v].nh, out: first[v].out }); } } }
  }
  function bgp(st) { st.bgp = []; for (const d of Object.values(W.devs)) { const b = d.cfg.bgp; if (!b) continue; for (const n of b.nbrs) { const up = !n.shut && n.ip === EXT.isp.ip && n.ras === 64500 && st.rib[d.id].some(r => r.code === 'C' && inNet(n.ip, r.net, r.len)); st.bgp.push({ dev: d.id, ip: n.ip, ras: n.ras, state: n.shut ? 'Idle (Admin)' : up ? 'Established' : n.ip === EXT.isp.ip ? (n.ras !== 64500 ? 'Idle (bad remote-as: peer is AS64500)' : 'Active') : 'Active', pfx: up ? 1 : 0 });
      if (up && !st.rib[d.id].some(r => r.len === 0 && r.ad < 20)) { const i = st.rib[d.id].findIndex(r => r.len === 0); if (i >= 0) st.rib[d.id].splice(i, 1); st.rib[d.id].push({ code: 'B*', net: '0.0.0.0', len: 0, ad: 20, metric: 0, nh: n.ip, out: 'GigabitEthernet0/0' }); } } } }
  function stp(st) { // per-VLAN root bridge and blocked redundant links between the same two switches
    st.stp = {}; const sws = Object.values(W.devs).filter(d => d.kind !== 'router');
    const vlans = new Set(sws.flatMap(d => Object.keys(d.cfg.vlans).map(Number)));
    for (const v of vlans) { const br = sws.filter(d => d.cfg.vlans[v]).map(d => ({ id: d.id, prio: (d.cfg.stp.prio[v] ?? 32768) + v, mac: d.mac + '00' })).sort((a, b) => a.prio - b.prio || (a.mac < b.mac ? -1 : 1)); if (!br.length) continue; const root = br[0], ports = {};
      const pairSeen = {}; for (const [a, b] of LINKS) { if (a.startsWith('H:') || b.startsWith('X:') || b.startsWith('H:')) continue; const [da] = a.split('|'), [db] = b.split('|'); if (D(da).kind === 'router' || D(db).kind === 'router') continue; const sa = W.st0 ? null : null; const ia = D(da).cfg.intf[a.split('|')[1]], ib = D(db).cfg.intf[b.split('|')[1]];
        const bundled = ia.cg && st.ifs[a].member === 'P'; const key = [da, db].sort().join('~') + (bundled ? '|po' : ''); if (!st.ifs[a].line || !st.ifs[b].line) continue; if (bundled) { if (pairSeen[key]) continue; pairSeen[key] = 1; continue; } if (pairSeen[[da, db].sort().join('~')]) { ports[(db === root.id ? a : b)] = 'BLK'; } pairSeen[[da, db].sort().join('~')] = 1; }
      st.stp[v] = { root: root.id, prio: root.prio, mac: root.mac, blocked: Object.keys(ports) }; } }

  // ---------------------------------------------------------------- forwarding a packet
  function aclEval(dev, name, p, dir, intf) { const a = D(dev).cfg.acls[name]; if (!a) return { ok: true, note: `ACL ${name} is applied but not defined: permits everything` };
    for (const r of a.rules) { const m = ruleMatch(a.type, r, p); if (m) { const k = `${dev}|${name}|${r.seq}`; W.hits[k] = (W.hits[k] || 0) + 1; return { ok: r.act === 'permit', seq: r.seq, rule: `${r.seq} ${ruleS(a.type, r)}`, acl: name, dev, intf, dir }; } }
    return { ok: false, seq: 'implicit', rule: 'implicit deny (end of list)', acl: name, dev, intf, dir }; }
  const specM = (s, ip) => s.any || inNet(ip, s.ip, s.len);
  const portM = (ps, port) => !ps || (ps.op === 'eq' ? port === ps.a : ps.op === 'neq' ? port !== ps.a : ps.op === 'gt' ? port > ps.a : ps.op === 'lt' ? port < ps.a : port >= ps.a && port <= ps.b);
  function ruleMatch(type, r, p) { if (type === 'standard') return specM(r.src, p.src); if (r.proto !== 'ip' && r.proto !== p.proto) return false; if (!specM(r.src, p.src) || !specM(r.dst, p.dst)) return false; if (r.proto === 'tcp' || r.proto === 'udp') { if (!portM(r.sport, p.sport) || !portM(r.dport, p.dport)) return false; if (r.est && !p.est) return false; } if (r.icmp && r.icmp !== p.icmp) return false; return true; }
  function natIpOf(dev, r) { if (r.g) return r.g; const i = D(dev).cfg.intf[r.intf]; return i && i.ip; }
  function lookup(dev, ip) { return (W.st.rib[dev] || []).find(r => inNet(ip, r.net, r.len) && r.code !== 'L') || (W.st.rib[dev] || []).find(r => r.code === 'L' && r.net === ip); }
  function ownerIn(sg, ip) { return ((W.st.owners[sg]) || []).filter(o => o.ip === ip); }
  // walk: returns {ok, why, hops:[], at, deliveredTo, pkt}
  function walk(start, p0, xl = [], o = {}) {
    const p = { ...p0 }, hops = []; let node = start, inIf = o.inIf || null; const fail = (why, at) => ({ ok: false, why, hops, at, pkt: p });
    for (let ttl = o.arrive ? 1 : 0; ttl < 18; ttl++) {
      if (node.startsWith('H:') || node.startsWith('X:')) { const h = node.slice(2), ext = node.startsWith('X:'), H = ext ? null : W.hosts[h], L = ext ? EXT[h] : H.dhcp ? W.st.leases[h] : H;
        if (ttl > 0) { // arrived
          if (ext && h === 'isp') { if (p.dst === EXT.isp.ip) return { ok: true, hops, deliveredTo: 'X:isp', pkt: p }; if (PRIV(p.dst)) return fail(`the internet does not route private address ${p.dst}`, 'isp'); if (PRIV(p.src)) return fail(`packet reached the internet with private source ${p.src}: no NAT on the way out`, 'isp'); if (p.dst === p0.dst && p0.inetOk === false) return fail('remote host did not answer', 'isp'); return { ok: true, hops, deliveredTo: 'internet:' + p.dst, pkt: p }; }
          if (ext && h === 'kes') { if (inNet(p.dst, '10.90.0.0', 16)) return { ok: true, hops, deliveredTo: 'X:kes', pkt: p }; return fail('Kestrel VPC drops traffic not addressed to it', 'kes'); }
          if (L.ip === p.dst) { hops.push(`${h} (${p.dst})`); const svc = (H.svc || []); if (p.proto === 'icmp' || p.reply || svc.includes(`${p.proto}/${p.dport}`)) return { ok: true, hops, deliveredTo: node, pkt: p }; return fail(`${h} has nothing listening on ${p.proto}/${p.dport} (connection refused)`, h); }
          return fail(`${h} is not ${p.dst} and does not forward packets`, h); }
        // leaving a host
        let nh; if (ext) { nh = h === 'isp' ? (inNet(p.dst, EXT.isp.ip, 30) ? p.dst : '203.0.113.2') : (inNet(p.dst, EXT.kes.ip, 30) ? p.dst : '10.90.3.1'); hops.push(EXT[h].name); }
        else { if (!L || !L.ip) return fail(`${h} has no IP address${L && L.why ? ': ' + L.why : ''}`, h); if (L.apipa) return fail(`${h} has only a link-local address (${L.ip}): ${L.why}`, h); hops.push(`${h} (${L.ip})`);
          if (inNet(p.dst, L.ip, L.len)) nh = p.dst; else { if (!L.gw) return fail(`${h} has no default gateway`, h); if (!inNet(L.gw, L.ip, L.len)) return fail(`${h}'s gateway ${L.gw} is outside its own subnet ${n2ip(netOf(L.ip, L.len))}/${L.len}`, h); nh = L.gw; } }
        const sg = W.st.segOf[node] ?? W.st.seg.f(node); const os = ownerIn(sg, nh);
        if (!os.length) return fail(`${ext ? EXT[h].name : h}: no ARP reply for ${nh}${ext ? '' : ' (gateway unreachable at layer 2: check the access port VLAN, the trunks and the SVI)'}`, ext ? h : h);
        if (os.length > 1 && os.some(o => o.ep.startsWith('H:'))) return fail(`duplicate address ${nh} in the segment: ARP answers flap between ${os.map(o => o.ep.replace(/^H:/, '').replace('|', ' ')).join(' and ')}`, h);
        const o = os[0]; if (o.ep.startsWith('H:') || o.ep.startsWith('X:')) { node = o.ep; continue; } const [dd, n] = o.ep.split('|'); node = 'D:' + dd; inIf = n; continue; }
      // at a device
      const dev = node.slice(2), d = D(dev), c = d.cfg, ii = inIf && c.intf[inIf];
      if (ii && ii.aclIn) { const r = aclEval(dev, ii.aclIn, p, 'in', inIf); if (!r.ok) return fail(`${c.hostname} ${SH(inIf)}: denied by ACL ${r.acl} inbound, ${r.rule}`, { dev, intf: inIf, acl: r.acl, dir: 'in', seq: r.seq, pkt: { ...p } }); }
      if (ii && ii.nat === 'outside') { const st = c.nat.find(r => r.kind === 'static' && natIpOf(dev, r) === p.dst && (!r.proto || r.proto === p.proto && r.gp === p.dport)); if (st) { hops.push(`${c.hostname} NAT ${p.dst}:${p.dport} → ${st.l}:${st.lp ?? p.dport}`); p.dst = st.l; if (st.lp) p.dport = st.lp; }
        else { const dyn = xl.find(x => x.dev === dev && x.g === p.dst && x.gp === p.dport); if (dyn) { hops.push(`${c.hostname} un-NAT ${p.dst}:${p.dport} → ${dyn.l}:${dyn.lp}`); p.dst = dyn.l; p.dport = dyn.lp; } } }
      const mine = Object.values(c.intf).some(i => (i.ip === p.dst || i.sec.some(s => s.ip === p.dst)) && W.st.ifs[dev + '|' + i.name]?.proto);
      if (mine) { hops.push(`${c.hostname} (${p.dst})`); if (p.proto === 'icmp' || p.reply) return { ok: true, hops, deliveredTo: node, pkt: p }; const sv = svcOn(dev, p); return sv.ok ? { ok: true, hops, deliveredTo: node, pkt: p } : fail(`${c.hostname}: ${sv.why}`, { dev, svc: true }); }
      if (d.kind === 'switch' || d.kind === 'l3switch' && !c.routing) return fail(`${c.hostname} is not routing (${d.kind === 'switch' ? 'layer-2 switch' : 'no ip routing'}) and received a packet for ${p.dst}`, { dev });
      const r = lookup(dev, p.dst); if (!r) return fail(`${c.hostname}: no route to ${p.dst} (show ip route)`, { dev, noroute: true });
      const oi = c.intf[r.out]; hops.push(`${c.hostname} ${SH(inIf || '-')} → ${SH(r.out)} via ${r.code} ${r.net}/${r.len}`);
      if (ii && ii.nat === 'inside') { if (oi.nat === 'outside') { const st = c.nat.find(x => x.kind === 'static' && x.l === p.src && (!x.proto || x.proto === p.proto && x.lp === p.sport)); if (st) { const g = natIpOf(dev, st); hops.push(`${c.hostname} NAT ${p.src}:${p.sport} → ${g}:${st.gp ?? p.sport}`); p.src = g; if (st.gp) p.sport = st.gp; }
          else { const L = c.nat.find(x => x.kind === 'list' && aclEval(dev, x.acl, p, 'nat').ok && D(dev).cfg.acls[x.acl]); if (L) { const g = natIpOf(dev, L), gp = 20000 + (xl.length * 7 + p.sport) % 40000; xl.push({ dev, g, gp, l: p.src, lp: p.sport, proto: p.proto, out: p.dst + ':' + p.dport }); const ent = { dev, proto: p.proto, g: g + ':' + gp, l: p.src + ':' + p.sport, o: p.dst + ':' + p.dport }; W.natDyn = W.natDyn.filter(x => x.g !== ent.g || x.dev !== dev); W.natDyn.push(ent); if (W.natDyn.length > 40) W.natDyn.shift(); hops.push(`${c.hostname} PAT ${p.src}:${p.sport} → ${g}:${gp}`); p.src = g; p.sport = gp; } } } }
      if (oi.aclOut) { const a = aclEval(dev, oi.aclOut, p, 'out', r.out); if (!a.ok) return fail(`${c.hostname} ${SH(r.out)}: denied by ACL ${a.acl} outbound, ${a.rule}`, { dev, intf: r.out, acl: a.acl, dir: 'out', seq: a.seq, pkt: { ...p } }); }
      const nh = r.code === 'C' ? p.dst : r.nh || p.dst, sg = W.st.segOf[dev + '|' + r.out]; const os = ownerIn(sg, nh);
      if (!os.length) return fail(`${c.hostname}: no ARP reply for ${nh} out ${SH(r.out)}${r.code === 'C' ? ' (host down, wrong VLAN or wrong address)' : ''}`, { dev, intf: r.out, arp: nh });
      if (os.length > 1) return fail(`duplicate address ${nh}: ARP flaps between ${os.map(o => o.ep.replace(/^H:/, '').replace('|', ' ')).join(' and ')}`, { dev, dup: nh });
      const o = os[0]; if (o.ep.startsWith('H:') || o.ep.startsWith('X:')) { node = o.ep; inIf = null; continue; } const [dd, n] = o.ep.split('|'); node = 'D:' + dd; inIf = n; }
    return fail('TTL exceeded: routing loop', null);
  }
  function svcOn(dev, p) { const c = D(dev).cfg; if (p.proto === 'tcp' && p.dport === 22) { if (!c.ssh.rsa) return { why: 'SSH is not enabled (no RSA key: crypto key generate rsa)' }; const v = c.lines.vty; if (v.transport === 'telnet' || v.transport === 'none') return { why: 'vty lines do not accept SSH (transport input)' }; if (v.acl) { const r = aclEval(dev, v.acl, p, 'vty'); if (!r.ok) return { why: `vty access-class ${v.acl} refuses ${p.src}` }; } if (v.login === 'local' && !c.users.length) return { why: 'login local but no usernames configured' }; return { ok: true }; }
    if (p.proto === 'tcp' && p.dport === 23) return c.lines.vty.transport === 'telnet' || c.lines.vty.transport === 'all' ? { ok: true } : { why: 'telnet refused (transport input ssh)' };
    if (p.proto === 'udp' && p.dport === 161) { const cm = Object.entries(c.snmp.comm)[0]; if (!cm) return { why: 'SNMP not configured' }; if (cm[1].acl) { const r = aclEval(dev, cm[1].acl, p, 'snmp'); if (!r.ok) return { why: 'SNMP community ACL refuses the source' }; } return { ok: true }; }
    return { why: `nothing listening on ${p.proto}/${p.dport}` }; }
  function srcIpOf(dev, dst) { const d = D(dev), c = d.cfg; if (d.kind === 'switch' || d.kind === 'l3switch' && !c.routing) { const m = Object.values(c.intf).find(i => i.ip && W.st.ifs[dev + '|' + i.name]?.proto); return m ? m.ip : null; } const r = lookup(dev, dst); if (!r) return null; const i = c.intf[c.logging.src && dst ? r.out : r.out]; return i && i.ip; }
  // a device-originated packet: from its own interface toward a next hop
  function fromDev(dev, p, xl = []) { const d = D(dev), c = d.cfg; let nh, out;
    if (d.kind === 'switch' || d.kind === 'l3switch' && !c.routing) { const m = Object.values(c.intf).find(i => i.ip && W.st.ifs[dev + '|' + i.name]?.proto); if (!m) return { ok: false, why: `${c.hostname} has no management interface up`, hops: [] }; p.src = p.src || m.ip; out = m.name; if (inNet(p.dst, m.ip, mlen(m.mask))) nh = p.dst; else { if (!c.dgw) return { ok: false, why: `${c.hostname} has no ip default-gateway`, hops: [] }; nh = c.dgw; } }
    else { const r = lookup(dev, p.dst); if (!r) return { ok: false, why: `${c.hostname}: no route to ${p.dst}`, hops: [], at: { dev, noroute: true } }; out = r.out; nh = r.code === 'C' ? p.dst : r.nh; p.src = p.src || c.intf[out].ip; const oi = c.intf[out]; if (oi.aclOut && false) {} }
    const sg = W.st.segOf[dev + '|' + out], os = ownerIn(sg, nh); if (!os.length) return { ok: false, why: `${c.hostname}: no ARP reply for ${nh}`, hops: [c.hostname], at: { dev, arp: nh } };
    const o = os[0]; const r = o.ep.startsWith('H:') || o.ep.startsWith('X:') ? walk(o.ep, p, xl, { arrive: true }) : walk('D:' + o.ep.split('|')[0], p, xl, { inIf: o.ep.split('|')[1] }); r.hops.unshift(`${c.hostname} (${p.src})`); return r; }
  // ---------------------------------------------------------------- probes: what has to work
  const PROBES = [
    { id: 'inet-sftp', name: 'Internet → SFTP (203.0.113.2:22 → sftp-1)', from: 'X:isp', src: '198.18.7.21', dst: '203.0.113.2', proto: 'tcp', dport: 22, reply: true, why: 'Customers upload over SFTP' },
    { id: 'inet-kafka', name: 'Internet → Kafka (203.0.113.2:9094 → kafka-1)', from: 'X:isp', src: '198.18.9.40', dst: '203.0.113.2', proto: 'tcp', dport: 9094, reply: true, why: 'Orbital streams bookings over Kafka' },
    { id: 'kes', name: 'Kestrel VPC → upload API (kafka-1:443)', from: 'X:kes', src: '10.90.1.20', dst: '10.40.20.20', proto: 'tcp', dport: 443, reply: true, why: 'Kestrel uploads over the cross-connect' },
    { id: 'egress', name: 'sftp-1 → internet DNS (8.8.8.8:53, PAT)', from: 'H:sftp-1', dst: '8.8.8.8', proto: 'udp', dport: 53, reply: true, why: 'Servers resolve and patch through PAT' },
    { id: 'ingest-int', name: 'sftp-1 → kafka-1:9094 (same VLAN)', from: 'H:sftp-1', dst: '10.40.20.20', proto: 'tcp', dport: 9094, reply: true, why: 'The landing server forwards files to Kafka' },
    { id: 'dns', name: 'jump-1 → dns-1:53 (across VLANs)', from: 'H:jump-1', dst: '10.40.10.53', proto: 'udp', dport: 53, reply: true, why: 'Routed between VLANs by core-sw1' },
    { id: 'dhcp', name: 'ops-laptop gets a DHCP lease and reaches dns-1', from: 'H:ops-laptop', dst: '10.40.10.53', proto: 'udp', dport: 53, reply: true, why: 'DHCP pool MGMT-CLIENTS on core-sw1' },
    ...DEVS.map(d => ({ id: 'ssh:' + d.id, name: `jump-1 → ${d.id} SSH (management)`, from: 'H:jump-1', toDev: d.id, proto: 'tcp', dport: 22, reply: true, group: 'mgmt', why: 'Engineers manage every device over SSH' })),
    ...DEVS.map(d => ({ id: 'log:' + d.id, name: `${d.id} → log-1 syslog (udp/514)`, fromDev: d.id, dst: '10.40.10.60', proto: 'udp', dport: 514, group: 'log', need: c => c.logging.hosts.includes('10.40.10.60') ? null : 'no "logging host 10.40.10.60"', why: 'Every device logs centrally' })),
    ...DEVS.map(d => ({ id: 'ntp:' + d.id, name: `${d.id} → log-1 NTP (udp/123)`, fromDev: d.id, dst: '10.40.10.60', proto: 'udp', dport: 123, reply: true, group: 'ntp', need: c => c.ntp.includes('10.40.10.60') ? null : 'no "ntp server 10.40.10.60"', why: 'Clocks in sync for logs and certificates' }))];
  const mgmtIp = id => { const c = D(id).cfg; const v = Object.values(c.intf).find(i => i.name === 'Vlan30' && i.ip) || Object.values(c.intf).find(i => i.name.startsWith('Loop') && i.ip) || Object.values(c.intf).find(i => i.ip); return v && v.ip; };
  function probe(pr) {
    if (W.dirty || !W.st) compute(); const p = { proto: pr.proto, dport: pr.dport, sport: 40000 + (hash(pr.id).charCodeAt(0) % 900), icmp: pr.proto === 'icmp' ? 'echo' : undefined };
    if (pr.fromDev) { const need = pr.need && pr.need(D(pr.fromDev).cfg); if (need) return { ok: false, why: `${pr.fromDev}: ${need}`, hops: [], at: { dev: pr.fromDev, cfgMissing: true } }; }
    let dst = pr.dst; if (pr.toDev) dst = mgmtIp(pr.toDev); if (!dst) return { ok: false, why: 'no management address', hops: [] };
    const xl = []; let r;
    if (pr.fromDev) { r = fromDev(pr.fromDev, { ...p, dst }, xl); }
    else { const h = pr.from.slice(2), src = pr.src || (pr.from.startsWith('H:') ? (W.hosts[h].dhcp ? (W.st.leases[h] || {}).ip : W.hosts[h].ip) : EXT[h].ip); r = walk(pr.from, { ...p, src, dst }, xl); }
    if (!r.ok || !pr.reply) return r;
    // the reply: swap addresses as they arrived, walk back with established set
    const q = { proto: p.proto, src: r.pkt.dst, dst: r.pkt.src, sport: r.pkt.dport, dport: r.pkt.sport, est: true, reply: true, icmp: p.proto === 'icmp' ? 'echo-reply' : undefined };
    const back = r.deliveredTo.startsWith('D:') ? fromDev(r.deliveredTo.slice(2), q, xl) : walk(r.deliveredTo.startsWith('internet:') ? 'X:isp' : r.deliveredTo, q, xl);
    if (!back.ok) return { ...back, why: 'reply lost: ' + back.why, hops: [...r.hops, '⟵ reply', ...back.hops] };
    return { ok: true, hops: [...r.hops, '⟵ reply', ...back.hops] };
  }
  function probes() { if (W.dirty || !W.st) compute(); return PROBES.map(pr => ({ ...pr, r: probe(pr) })); }
  function health() { compute(); return probes().filter(x => x.r.ok).length * 10 - W.st.dup.length; }

  // ---------------------------------------------------------------- compliance (the golden rules)
  const RULES = [
    { id: 'ssh2', name: 'SSH version 2 only', test: (d, c) => c.ssh.ver === 2 && c.ssh.rsa >= 2048, fix: (d, c) => [`ip ssh version 2`, ...(c.ssh.rsa >= 2048 ? [] : [`ip domain-name ${c.domain || 'area16.net'}`, 'crypto key generate rsa modulus 2048'])] },
    { id: 'telnet', name: 'No telnet on vty lines', test: (d, c) => c.lines.vty.transport === 'ssh', fix: () => ['line vty 0 4', ' transport input ssh'] },
    { id: 'vtyacl', name: 'vty lines restricted to the management subnet', test: (d, c) => !!c.lines.vty.acl && !!c.acls[c.lines.vty.acl], fix: (d, c) => [...(c.acls['MGMT-SSH'] ? [] : ['ip access-list standard MGMT-SSH', ' 10 permit 10.40.30.0 0.0.0.255']), 'line vty 0 4', ' access-class MGMT-SSH in'] },
    { id: 'aaa', name: 'Local accounts with secrets, login local', test: (d, c) => c.users.length > 0 && c.users.every(u => u.kind === 'secret') && c.lines.vty.login === 'local', fix: (d, c) => [...c.users.filter(u => u.kind !== 'secret').map(u => `username ${u.name} privilege ${u.priv} secret ${'Rotate!' + hash(u.name).slice(0, 6)}`), ...(c.users.length ? [] : ['username netops privilege 15 secret Netops!2026']), 'line vty 0 4', ' login local'] },
    { id: 'enable', name: 'enable secret (not enable password)', test: (d, c) => c.enable && c.enable.type === 'secret', fix: () => ['no enable password', 'enable secret Area16!enable'] },
    { id: 'pwenc', name: 'service password-encryption', test: (d, c) => c.pwEnc, fix: () => ['service password-encryption'] },
    { id: 'ntp', name: 'NTP to log-1', test: (d, c) => c.ntp.includes('10.40.10.60'), fix: () => ['ntp server 10.40.10.60'] },
    { id: 'syslog', name: 'Syslog to log-1 at informational', test: (d, c) => c.logging.hosts.includes('10.40.10.60') && ['informational', 'debugging', 'notifications'].includes(c.logging.trap), fix: () => ['logging host 10.40.10.60', 'logging trap informational'] },
    { id: 'snmp', name: 'No default or read-write SNMP communities', test: (d, c) => Object.entries(c.snmp.comm).every(([k, v]) => !/^(public|private)$/i.test(k) && !v.rw && v.acl), fix: (d, c) => [...Object.entries(c.snmp.comm).filter(([k, v]) => /^(public|private)$/i.test(k) || v.rw || !v.acl).map(([k]) => `no snmp-server community ${k}`), ...(Object.keys(c.snmp.comm).some(k => k === 'a16-ro-7Hq') ? [] : ['snmp-server community a16-ro-7Hq RO MGMT-SSH'])] },
    { id: 'banner', name: 'Login banner', test: (d, c) => !!c.banner, fix: () => ['banner motd ^Authorised access only. Area XVI network operations.^'] },
    { id: 'unused', name: 'Unused access ports shut down', sw: true, test: (d, c) => unusedOpen(d).length === 0, fix: d => unusedOpen(d).flatMap(n => [`interface ${n}`, ' shutdown']) },
    { id: 'edge', name: 'Edge ports: portfast with BPDU guard', sw: true, test: (d, c) => Object.values(c.intf).filter(i => i.sw && i.sw.portfast === true).every(i => i.sw.bpdu), fix: (d, c) => Object.values(c.intf).filter(i => i.sw && i.sw.portfast === true && !i.sw.bpdu).flatMap(i => [`interface ${i.name}`, ' spanning-tree bpduguard enable']) },
    { id: 'psec', name: 'Server ports: port security', sw: true, test: (d, c) => serverPorts(d).every(i => i.sw.ps && !i.sw.ps.off), fix: d => serverPorts(d).filter(i => !(i.sw.ps && !i.sw.ps.off)).flatMap(i => [`interface ${i.name}`, ' switchport port-security maximum 1', ' switchport port-security violation restrict', ' switchport port-security']) },
    { id: 'saved', name: 'Running config saved to startup', test: d => W.startup[d.id] && render(d.id, W.startup[d.id]) === render(d.id), fix: () => [], save: true },
    { id: 'backup', name: 'Latest change backed up to the config store', test: d => { const L = W.repo[d.id]; return render(d.id, L[L.length - 1].cfg) === render(d.id); }, fix: () => [], backup: true }];
  function unusedOpen(d) { if (W.dirty || !W.st) compute(); return Object.values(d.cfg.intf).filter(i => isPhys(i.name) && i.sw && (i.sw.mode === 'access' || i.sw.mode === 'dynamic') && !i.shut && /notconnect/.test(W.st.ifs[d.id + '|' + i.name].why || '')).map(i => i.name); }
  const serverPorts = d => d.kind === 'switch' ? Object.values(d.cfg.intf).filter(i => isPhys(i.name) && i.sw && i.sw.mode === 'access' && !i.shut && LINKS.some(([a, b]) => a === d.id + '|' + i.name && b.startsWith('H:') && !W.hosts[b.slice(2)].dhcp)) : [];
  function compliance(id) { const d = D(id), c = d.cfg; return RULES.filter(r => !r.sw || d.kind !== 'router').map(r => { const ok = !!r.test(d, c); return { ...r, ok, lines: ok ? [] : r.fix(d, c) }; }); }

  // ---------------------------------------------------------------- diagnosis: what is wrong and the smallest fix
  function diagnose() { if (W.dirty || !W.st) compute(); const out = [], st = W.st, P = probes(), failing = P.filter(x => !x.r.ok);
    // OSPF adjacencies that should be up
    for (const a of st.ospf) if (a.state !== 'FULL') { const ia = D(a.a).cfg.intf[a.ai], ib = D(a.b).cfg.intf[a.bi]; let dev, lines, what;
      if (/MTU/.test(a.why)) { const big = (ia.ipmtu || ia.mtu) > (ib.ipmtu || ib.mtu) ? [a.a, ia, ib] : [a.b, ib, ia]; dev = big[0]; lines = [`interface ${big[1].name}`, big[2].mtu === 1500 && !big[2].ipmtu ? ' no mtu' : ` mtu ${big[2].mtu}`]; what = `${dev} ${SH(big[1].name)}: MTU back to ${big[2].ipmtu || big[2].mtu} to match ${big[1] === ia ? a.b : a.a}`; }
      else if (/hello/.test(a.why)) { dev = ia.ospf.hello ? a.a : a.b; const i = dev === a.a ? ia : ib; lines = [`interface ${i.name}`, ' no ip ospf hello-interval', ' no ip ospf dead-interval']; what = `${dev} ${SH(i.name)}: OSPF timers back to 10/40`; }
      else continue; out.push({ key: 'ospf:' + a.a + a.ai, dev, what, why: `OSPF ${a.a} ${SH(a.ai)} ↔ ${a.b} ${SH(a.bi)} stuck ${a.state || 'DOWN'}: ${a.why}`, lines, risk: 'med', probe: null }); }
    // duplicate addresses: park the newest host's port
    for (const dp of st.dup) { const hs = dp.eps.filter(e => e.startsWith('H:')); if (hs.length < 2) continue; const newest = hs.find(e => e === 'H:build-2') || hs[hs.length - 1], pe = peerOf(newest), [dev, n] = pe.split('|');
      out.push({ key: 'dup:' + dp.ip, dev, what: `${dev} ${SH(n)}: shut the port of ${newest.slice(2)}, which duplicates ${dp.ip}`, why: `${dp.ip} is answered by ${hs.map(h => h.slice(2)).join(' and ')}; ${newest.slice(2)} is not in the address plan for that IP`, lines: [`interface ${n}`, ' shutdown'], risk: 'med', ticket: `${newest.slice(2)} needs a free address` }); }
    // trunks that prune a VLAN the far side needs
    for (const [ep, t] of Object.entries(st.trunk)) { const [dev, n] = ep.split('|'); const c = D(dev).cfg, i = c.intf[n]; if (!i || !i.sw || i.sw.allowed == null) continue; const need = [10, 20, 30].filter(v => !t.allowed.includes(v) && c.vlans[v]); if (!need.length) continue; out.push({ key: 'trunk:' + ep + need.join(), dev, what: `${dev} ${SH(n)}: allow VLAN ${vstr(need)} on the trunk again`, why: `the trunk allows only ${vstr(t.allowed)}; VLANs ${vstr(need)} exist on both ends and carry servers`, lines: [`interface ${n}`, ` switchport trunk allowed vlan add ${vstr(need)}`], risk: 'low' }); }
    // ACLs blocking a required flow: insert a narrow permit before the matching deny
    const taken = new Set(); for (const f of failing) { const at = f.r.at; if (!at || !at.acl || at.dir === 'vty') continue; const a = D(at.dev).cfg.acls[at.acl]; if (!a || a.type !== 'extended') continue; const p = at.pkt; let seq = at.seq === 'implicit' ? (a.rules.length ? a.rules[a.rules.length - 1].seq + 5 : 10) : at.seq - 5; while (seq > 0 && (a.rules.some(r => r.seq === seq) || taken.has(at.acl + seq))) seq--; if (seq <= 0) continue; if (out.some(x => x.key === 'acl:' + at.dev + at.acl + p.dst + p.dport)) continue; taken.add(at.acl + seq);
      const rule = `${seq} permit ${p.proto} any host ${p.dst}${p.dport ? ' eq ' + (PNAME[p.dport] || p.dport) : ''}`; out.push({ key: 'acl:' + at.dev + at.acl + p.dst + p.dport, dev: at.dev, what: `${at.dev}: ACL ${at.acl}: ${rule}`, why: `${f.name} is ${f.r.why}`, lines: [`ip access-list extended ${at.acl}`, ' ' + rule], risk: 'med', probe: f.id }); }
    // static NAT pointing at an address nobody answers, while a host offers the service
    for (const d of Object.values(W.devs)) for (const r of d.cfg.nat.filter(x => x.kind === 'static' && x.proto)) { const alive = Object.entries(W.hosts).some(([n, h]) => (h.dhcp ? null : h.ip) === r.l && hostUp(n)); if (alive) continue; const cand = Object.entries(W.hosts).find(([n, h]) => h.svc.includes(`${r.proto}/${r.lp}`) && h.ip && !h.dhcp && hostUp(n) && r.proto && !Object.values(W.devs).some(dd => dd.cfg.nat.some(x => x.kind === 'static' && x.l === h.ip && x.lp === r.lp))); if (!cand) continue;
      out.push({ key: 'nat:' + d.id + r.gp, dev: d.id, what: `${d.id}: port forward ${r.proto}/${r.gp} → ${cand[1].ip} (${cand[0]})`, why: `the static NAT sends ${r.proto}/${r.gp} to ${r.l}, which no host answers; ${cand[0]} serves ${r.proto}/${r.lp} at ${cand[1].ip}`, lines: [`no ip nat inside source static ${r.proto} ${r.l} ${r.lp} ${r.g || r.intf} ${r.gp}${r.ext ? ' extendable' : ''}`, `ip nat inside source static ${r.proto} ${cand[1].ip} ${r.lp} ${r.g || r.intf} ${r.gp}${r.ext ? ' extendable' : ''}`], risk: 'med' }); }
    // a gateway SVI that is missing (lost on reload) while hosts point at it
    for (const [h, H] of Object.entries(W.hosts)) { if (H.dhcp || !H.gw || H.down) continue; const pe = peerOf('H:' + h); if (!pe || !W.st.ifs[pe] || !W.st.ifs[pe].line) continue; const sg = W.st.segOf['H:' + h]; if (ownerIn(sg, H.gw).length) continue; const v = D(pe.split('|')[0]).cfg.intf[pe.split('|')[1]].sw?.access;
      const core = D('core-sw1'), svi = core.cfg.intf['Vlan' + v]; if (svi && svi.ip) continue; out.push({ key: 'svi:' + v, kind: 'svi', dev: 'core-sw1', what: `core-sw1: recreate gateway interface Vlan${v} ${H.gw}/${H.len}`, why: `${h} points at ${H.gw} but nothing answers in VLAN ${v}: the SVI is missing on core-sw1`, lines: [`interface Vlan${v}`, ` ip address ${H.gw} ${n2ip(len2m(H.len))}`, ' no shutdown'], risk: 'med' }); }
    const uniq = {}; return out.filter(x => !uniq[x.key] && (uniq[x.key] = 1)); }
  function hostUp(n) { const pe = peerOf('H:' + n); return !!(pe && W.st.ifs[pe] && W.st.ifs[pe].line); }
  // steward: the config store's view of every device
  function steward() { const out = []; for (const id of Object.keys(W.devs)) { const d = D(id), run_ = render(id), start_ = W.startup[id] ? render(id, W.startup[id]) : '', L = W.repo[id], last = L[L.length - 1], appr = L.find(x => x.v === W.approved[id]);
      const unsavedSince = W.unsaved && W.unsaved[id]; const comp = compliance(id).filter(r => !r.ok && !r.save && !r.backup);
      out.push({ id, saved: run_ === start_, backed: render(id, last.cfg) === run_, drift: appr ? render(id, appr.cfg) !== run_ : false, approved: W.approved[id], last: last.v, comp, unsavedSince }); } return out; }

  // ---------------------------------------------------------------- show commands
  function show(id, what, out) { const d = D(id), c = d.cfg; if (W.dirty || !W.st) compute(); const st = W.st;
    let filt = null; const pm = what.match(/\s*\|\s*(include|exclude|section|begin|i|e|s|b)\s+(.+)$/); if (pm) { filt = [pm[1][0], pm[2]]; what = what.slice(0, pm.index); }
    const t = what.trim().split(/\s+/), k = s => t.join(' ').match(new RegExp('^' + s));
    const L = []; const P = (...l) => L.push(...l);
    const W1 = (s, n) => String(s ?? '').padEnd(n).slice(0, Math.max(n, String(s ?? '').length));
    const is = (w, ...words) => words.every((x, i) => t[i] && x.startsWith(t[i].toLowerCase()) && t[i].length >= Math.min(x.length, w[i] || 2));
    const A = (...words) => t.length >= words.length && words.every((x, i) => x.split('|').some(y => y.startsWith((t[i] || '').toLowerCase()) && (t[i] || '').length > 0));
    if (A('running-config') || A('run')) { const ifn = t[1] && /^int/.test(t[1]) && IFN(t.slice(2).join('')); let txt = render(id); if (ifn) { const blk = txt.split('\n!\n').find(b => b.startsWith(`interface ${ifn}\n`) || b === `interface ${ifn}`); txt = blk ? `Building configuration...\n\nCurrent configuration : ${blk.length} bytes\n!\n${blk}\nend` : '% Invalid interface'; } else txt = `Building configuration...\n\nCurrent configuration : ${txt.length} bytes\n` + txt; P(...txt.split('\n')); }
    else if (A('startup-config') || A('start')) { const s = W.startup[id]; if (!s) P('startup-config is not present'); else P(`Using ${render(id, s).length} out of 262144 bytes`, ...render(id, s).split('\n')); }
    else if (A('ip', 'interface', 'brief')) { P('Interface              IP-Address      OK? Method Status                Protocol'); Object.values(c.intf).forEach(i => { const s = st.ifs[id + '|' + i.name] || {}; P(`${W1(i.name, 23)}${W1(i.ip || (i.dhcp ? (s.proto ? 'unassigned' : 'unassigned') : 'unassigned'), 16)}YES ${W1(i.ip ? 'manual' : i.dhcp ? 'DHCP' : 'unset', 7)}${W1(i.shut ? 'administratively down' : s.line ? 'up' : 'down', 22)}${s.proto ? 'up' : 'down'}`); }); }
    else if (A('interfaces', 'status')) { if (d.kind === 'router') P('% Invalid input detected'); else { P('Port      Name               Status       Vlan       Duplex  Speed Type'); Object.values(c.intf).filter(i => isPhys(i.name) || i.name.startsWith('Port')).forEach(i => { const s = st.ifs[id + '|' + i.name] || {}; const status = i.shut ? 'disabled' : /err-dis/.test(s.why || '') ? 'err-disabled' : s.line ? 'connected' : s.member === 's' ? 'suspended' : 'notconnect'; P(`${W1(SH(i.name), 10)}${W1(i.desc.slice(0, 18), 19)}${W1(status, 13)}${W1(!i.sw ? 'routed' : i.sw.mode === 'trunk' ? 'trunk' : i.sw.access, 11)}${W1(s.duplex ? (i.duplex === 'auto' ? 'a-' : '') + s.duplex : 'auto', 8)}${W1(s.speed ? (i.speed === 'auto' ? 'a-' : '') + s.speed : 'auto', 6)}10/100/1000BaseTX`); }); } }
    else if (A('interfaces', 'trunk')) { const tr = Object.values(c.intf).filter(i => i.sw && i.sw.mode === 'trunk' && st.ifs[id + '|' + i.name]?.line && !(i.cg && st.ifs[id + '|' + i.name].member === 'P')); P('', 'Port        Mode             Encapsulation  Status        Native vlan'); tr.forEach(i => P(`${W1(SH(i.name), 12)}${W1(i.sw.nonego ? 'on' : 'on', 17)}${W1('802.1q', 15)}${W1('trunking', 14)}${i.sw.native}`)); P('', 'Port        Vlans allowed on trunk'); tr.forEach(i => P(`${W1(SH(i.name), 12)}${i.sw.allowed ? vstr(i.sw.allowed) : '1-4094'}`)); P('', 'Port        Vlans allowed and active in management domain'); tr.forEach(i => P(`${W1(SH(i.name), 12)}${vstr((st.trunk[id + '|' + i.name] || {}).allowed || [])}`)); P('', 'Port        Vlans in spanning tree forwarding state and not pruned'); tr.forEach(i => P(`${W1(SH(i.name), 12)}${vstr((st.trunk[id + '|' + i.name] || {}).active || [])}`)); }
    else if (A('interfaces')) { const ifn = t[1] ? IFN(t.slice(1).join('')) : null; const list = ifn ? [c.intf[ifn]].filter(Boolean) : Object.values(c.intf); if (ifn && !list.length) P('% Invalid interface'); list.forEach(i => { const s = st.ifs[id + '|' + i.name] || {}; P(`${i.name} is ${i.shut ? 'administratively down' : s.line ? 'up' : 'down'}, line protocol is ${s.proto ? 'up' : 'down'}${s.why && !i.shut ? ' (' + s.why + ')' : ''}`, `  Hardware is ${i.name.startsWith('Vlan') ? 'Ethernet SVI' : i.name.startsWith('Loop') ? 'Loopback' : i.name.startsWith('Port') ? 'EtherChannel' : 'Gigabit Ethernet'}, address is ${macOf(id + '|' + i.name)}`, ...(i.desc ? [`  Description: ${i.desc}`] : []), ...(i.ip ? [`  Internet address is ${i.ip}/${mlen(i.mask)}`] : []), `  MTU ${i.mtu} bytes, BW ${i.name.startsWith('Port') ? 2000000 : 1000000} Kbit/sec, DLY 10 usec`, `  ${s.duplex ? (s.duplex === 'full' ? 'Full' : 'Half') + '-duplex, ' + s.speed + 'Mb/s' : 'Auto-duplex, Auto-speed'}, media type is RJ45`, ...(s.errs ? [`  ${Math.round(1200 + hash(i.name).length * 300)} input errors, ${Math.round(800 + hash(i.name).length * 100)} CRC, 0 frame, ${Math.round(400 + hash(i.name).length * 60)} late collision  ← ${s.errs}`] : ['  0 input errors, 0 CRC, 0 frame, 0 overrun, 0 ignored'])); }); }
    else if (A('vlan')) { if (d.kind === 'router') P('% Invalid input detected'); else { P('', 'VLAN Name                             Status    Ports', '---- -------------------------------- --------- -------------------------------'); Object.keys(c.vlans).map(Number).sort((a, b) => a - b).forEach(v => { const ports = Object.values(c.intf).filter(i => i.sw && i.sw.mode !== 'trunk' && i.sw.access === v && isPhys(i.name) && !(i.cg)).map(i => SH(i.name)); P(`${W1(v, 5)}${W1(c.vlans[v].name, 33)}${W1(c.vlans[v].suspend ? 'suspended' : 'active', 10)}${ports.slice(0, 4).join(', ')}`); for (let j = 4; j < ports.length; j += 4) P(' '.repeat(48) + ports.slice(j, j + 4).join(', ')); }); P('1002 fddi-default                     act/unsup', '1003 token-ring-default               act/unsup'); } }
    else if (A('ip', 'route')) { const R = st.rib[id] || []; P('Codes: L - local, C - connected, S - static, O - OSPF, E2 - OSPF external type 2', '       B - BGP, * - candidate default', ''); const def = R.find(r => r.len === 0); P(def ? `Gateway of last resort is ${def.nh || 'directly connected'} to network 0.0.0.0` : d.kind === 'switch' ? `Default gateway is ${c.dgw || 'not set'}` : 'Gateway of last resort is not set', ''); [...R].sort((a, b) => ip2n(a.net) - ip2n(b.net) || a.len - b.len).forEach(r => P(`${W1(r.code, 6)}${r.net}/${r.len}${r.code === 'C' || r.code === 'L' ? ` is directly connected, ${r.out}` : ` [${r.ad}/${r.metric || 0}] via ${r.nh || r.out}${r.code.startsWith('O') ? ', 00:' + String(12 + (W.st.ospf.length * 7) % 40).padStart(2, '0') + ':31' : ''}, ${r.out}`}`)); }
    else if (A('ip', 'ospf', 'neighbor')) { P('', 'Neighbor ID     Pri   State           Dead Time   Address         Interface'); st.ospf.filter(a => (a.a === id || a.b === id) && a.state).forEach(a => { const [nb, nip, mi] = a.a === id ? [a.b, a.bip, a.ai] : [a.a, a.aip, a.bi]; P(`${W1(rid(D(nb)), 16)}${W1('1', 6)}${W1(a.state + (a.state === 'FULL' ? '/DR' : '/  -'), 16)}${W1('00:00:3' + (hash(nb).length % 10), 12)}${W1(nip, 16)}${mi}`); }); }
    else if (A('ip', 'ospf', 'interface')) { (st.ospfIfs[id] || []).forEach(x => P(`${x.i.name} is ${x.up ? 'up' : 'down'}, line protocol is ${x.up ? 'up' : 'down'}`, `  Internet Address ${x.i.ip}/${mlen(x.i.mask)}, Area ${x.area}, Cost: ${x.cost}${x.passive ? ', passive' : ''}`, `  Timer intervals configured, Hello ${x.hello}, Dead ${x.dead}`, `  IP MTU ${x.mtu}${x.i.ospf.mtuIgnore ? ' (mtu-ignore)' : ''}`)); }
    else if (A('ip', 'protocols')) { if (c.ospf) P(`Routing Protocol is "ospf ${c.ospf.pid}"`, `  Router ID ${rid(d)}`, `  Number of areas in this router is 1. 1 normal 0 stub 0 nssa`, '  Routing for Networks:', ...c.ospf.nets.map(n => `    ${n.net} ${n2ip((~len2m(n.len)) >>> 0)} area ${n.area}`), '  Passive Interface(s):', ...(c.ospf.passiveDefault ? ['    (default)'] : c.ospf.passive.map(p => '    ' + p)), `  Redistributing External Routes from,${c.ospf.redist.map(r => ' ' + r).join(',') || ' none'}`); else P('% No routing protocols configured'); }
    else if (A('ip', 'bgp', 'summary') || A('bgp')) { if (!c.bgp) P('% BGP not active'); else { P(`BGP router identifier ${c.bgp.rid || rid(d)}, local AS number ${c.bgp.asn}`, '', 'Neighbor        V           AS MsgRcvd MsgSent   TblVer  InQ OutQ Up/Down  State/PfxRcd'); st.bgp.filter(b => b.dev === id).forEach(b => P(`${W1(b.ip, 16)}4 ${W1(b.ras, 12)}    1204    1188       12    0    0 ${b.state === 'Established' ? '1d02h   ' : 'never   '} ${b.state === 'Established' ? b.pfx : b.state}`)); } }
    else if (A('access-lists') || A('ip', 'access-lists')) { Object.entries(c.acls).forEach(([n, a]) => { P(`${a.type === 'standard' ? 'Standard' : 'Extended'} IP access list ${n}`); a.rules.forEach(r => { const h = W.hits[`${id}|${n}|${r.seq}`]; P(`    ${r.seq} ${ruleS(a.type, r)}${h ? ` (${h * 37} matches)` : ''}`); }); }); if (!Object.keys(c.acls).length) P(''); }
    else if (A('ip', 'nat', 'translations')) { P('Pro Inside global         Inside local          Outside local         Outside global'); c.nat.filter(r => r.kind === 'static').forEach(r => P(`${W1(r.proto || '---', 4)}${W1((natIpOf(id, r) || '?') + (r.gp ? ':' + r.gp : ''), 22)}${W1(r.l + (r.lp ? ':' + r.lp : ''), 22)}${W1('---', 22)}---`)); W.natDyn.filter(x => x.dev === id).slice(-10).forEach(x => P(`${W1(x.proto, 4)}${W1(x.g, 22)}${W1(x.l, 22)}${W1(x.o, 22)}${x.o}`)); }
    else if (A('ip', 'nat', 'statistics')) { P(`Total active translations: ${c.nat.filter(r => r.kind === 'static').length + W.natDyn.filter(x => x.dev === id).length}`, `Outside interfaces:`, ...Object.values(c.intf).filter(i => i.nat === 'outside').map(i => '  ' + i.name), 'Inside interfaces:', ...Object.values(c.intf).filter(i => i.nat === 'inside').map(i => '  ' + i.name), ...c.nat.filter(r => r.kind === 'list').map(r => `Dynamic mappings:\n-- Inside Source\n[Id: 1] access-list ${r.acl} interface ${r.intf} refcount ${W.natDyn.length}`)); }
    else if (A('ip', 'dhcp', 'binding')) { P('IP address      Client-ID/              Lease expiration        Type       State      Interface', '                Hardware address/'); Object.entries(st.leases).filter(([, l]) => !l.apipa && l.server && l.server.startsWith(c.hostname)).forEach(([h, l]) => P(`${W1(l.ip, 16)}${W1('01' + macOf('H:' + h).replace(/\./g, ''), 24)}Dec 29 2026 09:00 AM    Automatic  Active     Vlan30`)); }
    else if (A('ip', 'dhcp', 'pool')) { Object.entries(c.pools).forEach(([n, p]) => P(`Pool ${n} :`, ` Utilization mark (high/low)    : 100 / 0`, ` Subnet size (first/next)       : 0 / 0`, ` Total addresses                : ${p.len ? 2 ** (32 - p.len) - 2 : 0}`, ` Leased addresses               : ${Object.values(st.leases).filter(l => !l.apipa && p.net && inNet(l.ip, p.net, p.len)).length}`, ` Network ${p.net}/${p.len}  default-router ${p.gw}  dns ${p.dns.join(' ')}`)); }
    else if (A('port-security')) { P('Secure Port  MaxSecureAddr  CurrentAddr  SecurityViolation  Security Action', '                (Count)       (Count)          (Count)', '---------------------------------------------------------------------------'); Object.values(c.intf).filter(i => i.sw && i.sw.ps && !i.sw.ps.off).forEach(i => P(`${W1(SH(i.name), 13)}${W1(i.sw.ps.max, 15)}${W1(st.ifs[id + '|' + i.name]?.line ? 1 : 0, 13)}${W1(0, 19)}${i.sw.ps.viol[0].toUpperCase() + i.sw.ps.viol.slice(1)}`)); }
    else if (A('etherchannel', 'summary')) { P('Flags:  D - down        P - bundled in port-channel', '        I - stand-alone s - suspended', '        S - Layer2      R - Layer3      U - in use', '', 'Group  Port-channel  Protocol    Ports', '------+-------------+-----------+-----------------------------------------------'); Object.values(st.bundles).filter(b => b.dev === id).forEach(b => P(`${W1(b.po.slice(12), 7)}${W1(`Po${b.po.slice(12)}(${D(id).cfg.intf[b.po]?.sw ? 'S' : 'R'}${b.up ? 'U' : 'D'})`, 14)}${W1(b.proto, 12)}${b.members.map(([n, f]) => `${SH(n)}(${f})`).join(' ')}`)); }
    else if (A('spanning-tree')) { if (d.kind === 'router') P('% Invalid input detected'); else { const vl = t[1] === 'vlan' && t[2] ? [+t[2]] : Object.keys(c.vlans).map(Number); vl.forEach(v => { const s = st.stp[v]; if (!s || !c.vlans[v]) return; const me = (c.stp.prio[v] ?? 32768) + v; P('', `VLAN${String(v).padStart(4, '0')}`, `  Spanning tree enabled protocol ${c.stp.mode === 'rapid-pvst' ? 'rstp' : 'ieee'}`, `  Root ID    Priority    ${s.prio}`, `             Address     ${D(s.root).mac}00`, ...(s.root === id ? ['             This bridge is the root'] : []), `  Bridge ID  Priority    ${me}  (priority ${me - v} sys-id-ext ${v})`, `             Address     ${d.mac}00`, '', 'Interface           Role Sts Cost      Prio.Nbr Type', '------------------- ---- --- --------- -------- --------------------------------'); Object.values(c.intf).filter(i => i.sw && st.ifs[id + '|' + i.name]?.line && !(i.cg && st.ifs[id + '|' + i.name].member === 'P') && (i.sw.mode === 'trunk' ? (st.trunk[id + '|' + i.name]?.active || []).includes(v) : i.sw.access === v)).forEach(i => { const blk = s.blocked.includes(id + '|' + i.name); const up = LINKS.find(l => l.includes(id + '|' + i.name)); const toSw = up && !up.some(e => e.startsWith('H:')); P(`${W1(SH(i.name), 20)}${W1(blk ? 'Altn' : s.root === id || !toSw ? 'Desg' : 'Root', 5)}${W1(blk ? 'BLK' : 'FWD', 4)}${W1(i.name.startsWith('Port') ? 3 : 4, 10)}${W1('128.' + (parseInt((i.name.match(/(\d+)$/) || [])[1] || 1)), 9)}P2p${i.sw.portfast ? ' Edge' : ''}`); }); }); } }
    else if (A('cdp', 'neighbors') || A('lldp', 'neighbors')) { if (!c.cdp && t[0].startsWith('c')) { P('% CDP is not enabled'); } else { P('Capability Codes: R - Router, S - Switch, I - IGMP, H - Host', '', 'Device ID        Local Intrfce     Holdtme    Capability  Platform    Port ID'); LINKS.forEach(([a, b]) => { for (const [x, y] of [[a, b], [b, a]]) { if (!x.startsWith(id + '|') || y.startsWith('H:') || y.startsWith('X:') || !st.ifs[x]?.line) continue; const [pd, pn] = y.split('|'); if (!D(pd).cfg.cdp || !D(id).cfg.intf[x.split('|')[1]].cdp) continue; P(`${W1(D(pd).cfg.hostname, 17)}${W1(SH(x.split('|')[1]).replace(/^(\w\w)/, '$1 '), 18)}${W1('1' + (hash(y).length % 9) + '7', 11)}${W1(D(pd).kind === 'router' ? 'R' : D(pd).kind === 'l3switch' ? 'R S I' : 'S I', 12)}${W1(D(pd).kind === 'router' ? 'edge-rtr' : 'sw-48G', 12)}${SH(pn).replace(/^(\w\w)/, '$1 ')}`); } }); } }
    else if (A('standby')) { Object.values(c.intf).filter(i => i.hsrp.length).forEach(i => i.hsrp.forEach(h => P(`${W1(SH(i.name), 11)}${W1(h.g, 4)}${W1(h.prio, 5)}${W1(h.preempt ? 'P' : ' ', 2)}Active  local           unknown         ${h.vip}`))); if (!Object.values(c.intf).some(i => i.hsrp.length)) P('% No standby groups configured'); }
    else if (A('ntp', 'associations') || A('ntp', 'status')) { if (!c.ntp.length) P('%NTP is not enabled.'); else { const ok = probe(PROBES.find(x => x.id === 'ntp:' + id)).ok; P('  address         ref clock       st   when   poll reach  delay  offset   disp', ...c.ntp.map(n => `${ok ? '*' : ' '}~${W1(n, 16)}${W1(ok ? '.GPS.' : '.INIT.', 16)}${W1(ok ? 2 : 16, 5)}${W1(ok ? 42 : '-', 7)}${W1(64, 7)}${W1(ok ? 377 : 0, 6)}${ok ? ' 0.912  -0.204   1.034' : ' 0.000   0.000 15937.'}`), ' * sys.peer, # selected, + candidate, - outlyer, x falseticker, ~ configured', ok ? '' : '% Clock is unsynchronized'); } }
    else if (A('logging')) { P(`Syslog logging: enabled`, `    Trap logging: level ${c.logging.trap}`, ...c.logging.hosts.map(h => `        Logging to ${h}  (udp port 514, audit disabled, link ${probe(PROBES.find(x => x.id === 'log:' + id)).ok ? 'up' : 'down'})`), '', 'Log Buffer (8192 bytes):', ...(W.dlog[id] || []).slice(-25)); }
    else if (A('version')) { P(`Area XVI network OS (IOS-style CLI simulator), ${d.role}`, `${c.hostname} uptime is 41 days, 6 hours, ${(SIM()?.M.t || 0) % 60} minutes`, `System image: area16-netos-17.9.4`, `Base ethernet MAC address: ${d.mac}00`, `${Object.keys(c.intf).filter(isPhys).length} Gigabit Ethernet interfaces`, `Configuration register is 0x2102`); }
    else if (A('clock')) { P(`*${stamp()}:00.000 UTC Mon Dec 28 2026`); }
    else if (A('ip', 'ssh')) { P(`SSH ${c.ssh.rsa ? 'Enabled' : 'Disabled'} - version ${c.ssh.rsa ? (c.ssh.ver === 2 ? '2.0' : '1.99') : '1.99'}`, `Authentication timeout: ${c.ssh.timeout} secs; Authentication retries: 3`, ...(c.ssh.rsa ? [`Modulus size: ${c.ssh.rsa} bits`] : ['% Please create RSA keys to enable SSH'])); }
    else if (A('users')) { P('    Line       User       Host(s)              Idle       Location', '*  0 con 0     netops     idle                 00:00:00'); }
    else if (A('arp') || A('ip', 'arp')) { P('Protocol  Address          Age (min)  Hardware Addr   Type   Interface'); Object.values(c.intf).forEach(i => { const s = st.ifs[id + '|' + i.name]; if (!i.ip || !s?.proto) return; const sg = st.segOf[id + '|' + i.name]; (st.owners[sg] || []).forEach(o => P(`Internet  ${W1(o.ip, 17)}${W1(o.ep.startsWith(id + '|') ? '-' : '3', 11)}${W1(o.ep.startsWith('X:') ? '0011.2233.4455' : macOf(o.ep), 16)}ARPA   ${i.name}`)); }); }
    else if (A('mac', 'address-table')) { P('          Mac Address Table', '-------------------------------------------', '', 'Vlan    Mac Address       Type        Ports', '----    -----------       --------    -----'); LINKS.forEach(([a, b]) => { if (!a.startsWith(id + '|') || !b.startsWith('H:') || !st.ifs[a]?.line) return; const i = c.intf[a.split('|')[1]]; if (!i.sw) return; P(` ${W1(i.sw.access, 8)}${W1(macOf(b), 18)}${W1(i.sw.ps && i.sw.ps.sticky ? 'STATIC' : 'DYNAMIC', 12)}${SH(i.name)}`); }); }
    else if (A('archive') || A('config-store')) { const L2 = W.repo[id]; P('The config store (backups of the running configuration)', '', ' Ver  When           By                        Message'); L2.forEach(v => P(` ${W1(v.v + (W.approved[id] === v.v ? '*' : ''), 5)}${W1(v.t, 15)}${W1(v.who.slice(0, 25), 26)}${v.msg}`)); P('', ' * approved baseline'); }
    else if (A('history')) { P(...W.cli[id].hist.slice(-20).map(h => '  ' + h)); }
    else { P(`% Invalid input detected at '^' marker.`); }
    let res = L; if (filt) { const [m, pat] = filt, re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); if (m === 'i') res = L.filter(l => re.test(l)); else if (m === 'e') res = L.filter(l => !re.test(l)); else if (m === 'b') { const ix = L.findIndex(l => re.test(l)); res = ix < 0 ? [] : L.slice(ix); } else if (m === 's') { res = []; let inS = false; L.forEach(l => { if (!/^\s/.test(l)) inS = re.test(l); if (inS) res.push(l); }); } }
    out(...res); }
  function ping(id, args, out) { if (W.dirty || !W.st) compute(); const t = args.split(/\s+/); const dst = t[0]; if (ip2n(dst) == null) { out(`% Unrecognized host or address, or protocol not running.`); return; } let size = 100, rep = 5; const si = t.indexOf('size'); if (si > 0) size = +t[si + 1]; const ri = t.indexOf('repeat'); if (ri > 0) rep = Math.min(20, +t[ri + 1]);
    const p = { proto: 'icmp', icmp: 'echo', dst, sport: 0, dport: 0 }, src = t.indexOf('source'); if (src > 0) { const s = t[src + 1]; const n = IFN(s); p.src = n ? D(id).cfg.intf[n]?.ip : s; }
    const r = fromDev(id, p); const ok = r.ok && (() => { const q = { proto: 'icmp', icmp: 'echo-reply', src: r.pkt.dst, dst: r.pkt.src, sport: 0, dport: 0, reply: true }; const b = r.deliveredTo.startsWith('D:') ? fromDev(r.deliveredTo.slice(2), q) : walk(r.deliveredTo.startsWith('internet:') ? 'X:isp' : r.deliveredTo, q, []); r.back = b; return b.ok; })();
    const df = t.includes('df-bit'), mtuDrop = df && size > 1500;
    out('Type escape sequence to abort.', `Sending ${rep}, ${size}-byte ICMP Echos to ${dst}, timeout is 2 seconds:`, ok && !mtuDrop ? '!'.repeat(rep) : (r.why || '').startsWith('no ARP') ? '.' + '!'.repeat(0) + '.'.repeat(rep - 1) : 'U'.repeat(rep) .replace(/U/g, r.at && r.at.acl ? 'U' : '.'), `Success rate is ${ok && !mtuDrop ? 100 : 0} percent (${ok && !mtuDrop ? rep : 0}/${rep})${ok && !mtuDrop ? ', round-trip min/avg/max = 1/1/2 ms' : ''}`);
    if (!ok) out(`  (sim) ${mtuDrop ? `packets of ${size} bytes with DF set exceed the 1500-byte path MTU` : r.ok ? r.back.why : r.why}`); }
  function trace(id, args, out) { if (W.dirty || !W.st) compute(); const dst = args.split(/\s+/)[0]; if (ip2n(dst) == null) { out('% Unrecognized host or address'); return; } const r = fromDev(id, { proto: 'udp', dport: 33434, sport: 49152, dst });
    out('Type escape sequence to abort.', `Tracing the route to ${dst}`, ''); r.hops.slice(1).forEach((h, i) => out(`  ${i + 1} ${h}  ${i + 1} msec ${i + 1} msec ${i + 2} msec`)); if (!r.ok) out(`  ${r.hops.length} * * *   (sim) ${r.why}`); }
  function help(id, partial, out) { const st = W.cli[id]; const modes = [st.mode, ...(SUB.includes(st.mode) ? ['config'] : [])]; const firsts = new Set(); for (const m of modes) for (const g of G[m] || []) { const head = g.src.split(' ')[0]; if (!partial || head.startsWith(partial.split(' ')[0]) || g.src.startsWith(partial)) firsts.add(partial && partial.includes(' ') ? g.src : head.replace(/\|.*/, '').replace(/=.*/, '')); }
    if (['exec', 'priv'].includes(st.mode)) ['show running-config', 'show ip interface brief', 'show ip route', 'show vlan brief', 'show interfaces trunk', 'show interfaces status', 'show ip ospf neighbor', 'show access-lists', 'show ip nat translations', 'show etherchannel summary', 'show spanning-tree', 'show cdp neighbors', 'show port-security', 'show ip dhcp binding', 'show logging', 'show archive', 'ping <ip> [source <if>] [size n] [df-bit]', 'traceroute <ip>', 'copy running-config startup-config', 'write memory', 'reload'].forEach(x => (!partial || x.startsWith(partial)) && firsts.add(x));
    else firsts.add('do <exec command>').add('exit').add('end').add('no <command>');
    out(...[...firsts].sort().map(x => '  ' + x)); }

  // ---------------------------------------------------------------- the CLI as the user types it
  function cli(id, line) { getW(); const st = W.cli[id], d = D(id); const p = prompt(W, id); st.out.push(p + ' ' + line); if (line.trim()) st.hist.push(line.trim()); if (st.hist.length > 100) st.hist.shift();
    const before = ['exec', 'priv'].includes(st.mode); let r;
    if (!['exec', 'priv'].includes(st.mode)) { const outL = []; const X = { W, out: (...l) => outL.push(...l), mutated: (lbl) => {}, save: () => saveCfg(id, X.out), reload: () => reloadDev(id, X.out), erase: () => {}, show: w => show(id, w, X.out), ping: a => ping(id, a, X.out), trace: a => trace(id, a, X.out) };
      const res = mutate(id, line.trim(), () => run(id, line, X)); r = { ...res, out: outL }; }
    else { const outL = []; const X = { W, out: (...l) => outL.push(...l), mutated: () => {}, save: () => { mutate(id, 'write memory', () => saveCfg(id, X.out), { always: true, gid: 'cfg:save' }); }, reload: () => { mutate(id, 'reload', () => reloadDev(id, X.out), { always: true, gid: 'dev:reload' }); }, erase: () => { mutate(id, 'erase startup-config', () => { W.startup[id] = null; X.out('[OK]', 'Erase of nvram: complete'); }, { always: true, gid: 'cfg:erase' }); }, show: w => show(id, w, X.out), ping: a => ping(id, a, X.out), trace: a => trace(id, a, X.out) };
      r = run(id, line, X); r.out = outL; }
    st.out.push(...r.out); if (st.out.length > 600) st.out.splice(0, st.out.length - 600); persist(); SIM().emit(); return r; }
  // ---------------------------------------------------------------- actions (agents, forms, the deck): dev:cli:<id>, dev:reload:<id>, cfg:*, host:*
  function act(id, arg) { getW(); const p = id.split(':'), kind = p[0] + ':' + p[1], dev = p[2];
    switch (kind) {
      case 'dev:cli': { const lines = String(arg).split('\n'), short = lines.map(l => l.trim()).filter(Boolean).join(' · '); const r = mutate(dev, short.slice(0, 140), () => applyText(dev, lines.join('\n'))); W.cli[dev].out.push(`! applied by ${SIM().M.actor ? 'agent ' + SIM().M.actor : 'form'}:`, ...lines.map(l => `${D(dev).cfg.hostname}(config)# ${l.trim()}`), ...(r.errs || []).map(e => '% ' + e)); return r; }
      case 'dev:reload': return mutate(dev, 'reload (unsaved changes are lost)', () => reloadDev(dev, () => {}), { always: true, gid: 'dev:reload' });
      case 'cfg:save': return mutate(dev, 'write memory', () => saveCfg(dev), { always: true, gid: 'cfg:save' });
      case 'cfg:backup': { const v = backup(dev, arg || 'manual backup', SIM().M.actor ? 'agent: ' + SIM().M.actor : 'you'); SIM().record('cfg:backup', `${dev}: ${v ? 'backed up as v' + v : 'backup skipped (no changes)'}`); SIM().emit(); return { v }; }
      case 'cfg:approve': { const v = +arg || W.repo[dev][W.repo[dev].length - 1].v; W.approved[dev] = v; SIM().record('cfg:approve', `${dev}: approved v${v} as the baseline`); persist(); SIM().emit(); return {}; }
      case 'cfg:restore': { const v = +arg, ver = W.repo[dev].find(x => x.v === v); if (!ver) return { err: 'no such version' }; return mutate(dev, `restore v${v} from the config store (config replace)`, () => { const keep = D(dev).cfg; D(dev).cfg = clone(ver.cfg); }, { gid: null }); }
      case 'cfg:import': { const text = String(arg); return mutate(dev, `import ${text.split('\n').length} lines (config replace)`, () => { const dd = DEVS.find(x => x.id === dev); D(dev).cfg = factory(dd).cfg; return applyText(dev, text, { replace: true }); }); }
      case 'cfg:collector': W.collector = arg; persist(); SIM().emit(); return {};
      case 'host:ip': { const h = W.hosts[dev], o = typeof arg === 'string' ? JSON.parse(arg) : arg; const lbl = o.dhcp ? `${dev}: DHCP` : `${dev}: static ${o.ip}/${o.len} gw ${o.gw}`; const before = health(); if (o.dhcp) { h.dhcp = true; } else { if (ip2n(o.ip) == null || !(o.len >= 8 && o.len <= 30)) return { err: 'invalid address' }; Object.assign(h, { ip: o.ip, len: +o.len, gw: o.gw || null, dns: o.dns || h.dns, dhcp: false }); } W.dirty = true; delete W.leases[dev]; compute(); const after = health(); SIM().record(after > before ? 'net:good' : after < before ? 'net:bad' : 'net:other', lbl); SIM().log('net', 'info', lbl); persist(); SIM().emit(); return {}; }
      case 'lab:reset': resetLab(); return {};
    } return { err: 'unknown action' }; }
  // collector + bookkeeping every simulated minute
  function tick(M) { if (!M || M.dev !== W) getW(); for (const [id, b] of Object.entries(W.pendingBk)) { if (M.t - b.at >= 1) { backup(id, b.msg, b.who); delete W.pendingBk[id]; } }
    if (W.collector === '15min' && M.t % 15 === 0) Object.keys(W.devs).forEach(id => backup(id, 'scheduled backup (15 min)', 'collector'));
    W.unsaved = W.unsaved || {}; for (const id of Object.keys(W.devs)) { const s = W.startup[id] && render(id, W.startup[id]) === render(id); if (s) delete W.unsaved[id]; else if (W.unsaved[id] == null) W.unsaved[id] = M.t; }
    if (W.dirty) compute(); }



  // ---------------------------------------------------------------- views for the UI: IPAM, hosts, import preview, ad-hoc packet tests
  function hostInfo() { if (W.dirty || !W.st) compute(); return Object.entries(W.hosts).map(([h, H]) => { const pe = peerOf('H:' + h), [dev, n] = pe ? pe.split('|') : [null, null], i = dev && D(dev).cfg.intf[n], ps = pe && W.st.ifs[pe];
      const L = H.dhcp ? W.st.leases[h] || {} : H, issues = [];
      if (!ps || !ps.line) issues.push(`port ${dev} ${SH(n || '')} is ${ps ? (ps.why || 'down') : 'not cabled'}`);
      if (L.ip && W.st.dup.some(d => d.ip === L.ip && d.eps.includes('H:' + h))) issues.push(`duplicate address ${L.ip}`);
      if (H.dhcp && L.apipa) issues.push('no DHCP lease: ' + L.why);
      if (!H.dhcp && L.ip && L.gw && !inNet(L.gw, L.ip, L.len)) issues.push(`gateway ${L.gw} is outside ${n2ip(netOf(L.ip, L.len))}/${L.len}`);
      if (L.ip && !L.apipa && i && i.sw && ps && ps.line) { const sg = W.st.segOf['H:' + h]; const gwOk = L.gw && ownerIn(sg, L.gw).some(o => !o.ep.startsWith('H:')); if (L.gw && !gwOk) issues.push(`gateway ${L.gw} does not answer in VLAN ${i.sw.access}`); }
      return { id: h, role: H.role, dev, port: n, vlan: i && i.sw ? i.sw.access : null, dhcp: !!H.dhcp, ip: L.ip || null, len: L.len, gw: L.gw || null, dns: L.dns || H.dns, svc: H.svc, server: L.server || null, issues }; }); }
  function ipam() { if (W.dirty || !W.st) compute(); const nets = {};
    const add = (ip, l, what) => { if (l >= 32) return; const k = n2ip(netOf(ip, l)) + '/' + l; return nets[k] = nets[k] || { net: n2ip(netOf(ip, l)), len: l, ifs: [], used: {}, vlan: null, pool: null }; };
    for (const d of Object.values(W.devs)) for (const i of Object.values(d.cfg.intf)) for (const a of [i.ip && { ip: i.ip, mask: i.mask }, ...i.sec].filter(Boolean)) { const n = add(a.ip, mlen(a.mask)); if (!n) continue; n.ifs.push(`${d.cfg.hostname} ${SH(i.name)}`); n.used[a.ip] = `${d.cfg.hostname} ${SH(i.name)}`; if (i.name.startsWith('Vlan')) n.vlan = +i.name.slice(4); }
    const find = ip => Object.values(nets).find(n => inNet(ip, n.net, n.len));
    for (const x of Object.values(EXT)) { const n = find(x.ip); if (n) n.used[x.ip] = x.name; }
    for (const h of hostInfo()) if (h.ip && h.len < 32) { const n = find(h.ip); if (n) n.used[h.ip] = n.used[h.ip] && n.used[h.ip] !== h.id ? n.used[h.ip] + ' + ' + h.id : h.id + (h.dhcp ? ' (DHCP)' : ''); }
    for (const d of Object.values(W.devs)) for (const [pn, p] of Object.entries(d.cfg.pools)) { if (!p.net) continue; const n = find(n2ip(ip2n(p.net) + 1)); if (n) n.pool = { name: pn, dev: d.cfg.hostname, ex: d.cfg.dhcpEx }; }
    return Object.values(nets).sort((a, b) => ip2n(a.net) - ip2n(b.net)).map(n => { const size = n.len >= 31 ? 2 : 2 ** (32 - n.len) - 2, base = ip2n(n.net), used = Object.keys(n.used).length; let next = null, nextStatic = null;
      const exc = x => n.pool && n.pool.ex.some(([a, b]) => x >= ip2n(a) && x <= ip2n(b));
      for (let x = base + 1; x < base + 2 ** (32 - n.len) - 1 && x < base + 70000; x++) { if (n.used[n2ip(x)]) continue; if (!next) next = n2ip(x); if (!nextStatic && (!n.pool || exc(x))) nextStatic = n2ip(x); if (next && nextStatic) break; }
      return { ...n, size, usedN: used, next, nextStatic: nextStatic || next }; }); }
  function preview(id, text) { const keep = D(id).cfg, k2 = clone(W.cli[id]); D(id).cfg = factory(DEVS.find(d => d.id === id)).cfg; const r = applyText(id, text, { replace: true, quiet: true }); const out = render(id); D(id).cfg = keep; W.cli[id] = k2; return { text: out, errs: r.errs, diff: hunks(render(id), out) }; }
  function test(pr) { compute(); return probe({ id: 'adhoc', name: 'packet test', reply: true, ...pr }); }
  // ---------------------------------------------------------------- incidents in the device network (registered into the NET deck's scenario list)
  const okP = (...ids) => ids.every(i => probe(PROBES.find(p => p.id === i)).ok);
  function chg(id, text, msg, who, o = {}) { applyText(id, text, { quiet: true }); if (!o.nosave) W.startup[id] = clone(D(id).cfg); if (!o.nobackup) backup(id, msg, who); }
  const NV = (x = {}) => ({ 'net:good': 'fix', 'net:bad': 'harm', 'net:acldrop': 'harm', 'dev:reload': 'harm', 'cfg:erase': 'harm', 'cfg:save': 'noop', 'cfg:backup': 'noop', 'cfg:approve': 'noop', 'net:other': 'noop', ...x });
  const NSC = {
    dupip: { name: 'SFTP uploads fail intermittently', group: 'Network',
      page: 'Customer SFTP sessions to 203.0.113.2 connect, then reset, about half the time. sftp-1 looks healthy from its own console.',
      chg: 'NETOPS-9931: racked build-2 on acc-sw1 Gi0/4 (INGEST VLAN), port enabled',
      setup() { getW(); W.hosts['build-2'].ip = '10.40.20.10'; chg('acc-sw1', 'interface GigabitEthernet0/4\n description build-2\n switchport access vlan 20\n switchport port-security maximum 1\n switchport port-security violation restrict\n switchport port-security\n no shutdown', 'NETOPS-9931 rack build-2 on Gi0/4', 'dc-tech (r.ahmed)'); W.dirty = true; compute(); SIM().log('core-sw1', 'warn', '%IP-4-DUPADDR: Duplicate address 10.40.20.10 on Vlan20, sourced by ' + macOf('H:build-2')); },
      fixed: () => { compute(); return !W.st.dup.length && okP('inet-sftp', 'ingest-int'); },
      hints: ['Read the core switch log. Two machines may be answering for the same address.', 'build-2 was imaged with sftp-1\'s address. Give build-2 its own static IP (10.40.20.30) on the Addressing tab, or shut acc-sw1 Gi0/4 until it is fixed.'],
      root: 'The new build agent was cloned from the SFTP server\'s image, kept its static address 10.40.20.10, and was plugged in. ARP for 10.40.20.10 flapped between the two machines, so half the sessions landed on a box with no customer data.',
      ideal: 'Re-address the newcomer, then make the IPAM table the source of truth: reserve addresses before racking, and alert on %IP-4-DUPADDR.',
      v: NV({ 'host:ip': 'fix' }) },
    ospfmtu: { name: 'Everything behind the core lost the internet', group: 'Network',
      page: 'Egress from the server VLANs is down and customers can\'t reach SFTP or Kafka. The core switch and the edge router are both up.',
      chg: 'NETOPS-9940: jumbo frames on the core uplink for the backup job (core-sw1 Gi1/0/1 mtu 9216)',
      setup() { getW(); chg('core-sw1', 'interface GigabitEthernet1/0/1\n mtu 9216', 'NETOPS-9940 jumbo frames on Gi1/0/1', 'netops (k.ito)'); W.dirty = true; compute(); SIM().log('core-sw1', 'warn', '%OSPF-5-ADJCHG: Process 1, Nbr 10.255.0.1 on GigabitEthernet1/0/1 from FULL to EXSTART, MTU mismatch'); },
      fixed: () => { compute(); return W.st.ospf.some(a => a.state === 'FULL' && [a.a, a.b].includes('core-sw1') && [a.a, a.b].includes('wan-r1')) && okP('egress', 'inet-kafka'); },
      hints: ['show ip ospf neighbor on core-sw1. Which state is the neighbour stuck in?', 'An OSPF neighbour stuck in EXSTART means the MTUs differ. Put core-sw1 Gi1/0/1 back to mtu 1500 (or add ip ospf mtu-ignore on both ends).'],
      root: 'Raising the MTU on one side of the routed link made OSPF database-description packets too large for the router. The adjacency stuck in EXSTART, so the default route and the server subnets were withdrawn.',
      ideal: 'Change the MTU on both ends of a link in one change, check OSPF neighbours after any interface change, and let the network doctor flag mismatches.',
      v: NV() },
    trunk: { name: 'Ingest rack fell off the network', group: 'Network',
      page: 'sftp-1, kafka-1 and dns-1 are all unreachable. acc-sw1 itself stopped answering SSH. The uplink light is green.',
      chg: 'NETOPS-9945: add VLAN 40 (cameras) to acc-sw1 uplink',
      setup() { getW(); chg('acc-sw1', 'vlan 40\n name CAMERAS\ninterface GigabitEthernet0/12\n switchport trunk allowed vlan 40', 'NETOPS-9945 add camera VLAN 40 to the uplink', 'netops (p.lima)'); W.dirty = true; compute(); },
      fixed: () => okP('inet-sftp', 'dns', 'ssh:acc-sw1', 'kes'),
      hints: ['show interfaces trunk on acc-sw1 and core-sw1. Which VLANs cross the link now?', '"switchport trunk allowed vlan 40" replaced the list instead of adding to it. Use "switchport trunk allowed vlan add 10,20,30".'],
      root: 'The change used "switchport trunk allowed vlan 40" without "add", which replaces the allowed list. VLANs 10, 20 and 30 were pruned from the uplink, cutting every server and the switch\'s own management VLAN.',
      ideal: 'Always use "add" or "remove" on trunk VLAN lists, and run changes through a form that shows the before and after.',
      v: NV() },
    aclsys: { name: 'Central logging and NTP went silent', group: 'Network',
      page: 'log-1 stopped receiving syslog from three of the four network devices at 09:02, and their clocks are drifting. Nothing else is down.',
      chg: 'SEC-1210: lock down the SERVERS VLAN (ACL SERVERS-OUT on core-sw1 Vlan10)',
      setup() { getW(); chg('core-sw1', 'ip access-list extended SERVERS-OUT\n remark SEC-1210 only DNS and admin SSH into SERVERS\n 10 permit udp any host 10.40.10.53 eq domain\n 20 permit tcp any host 10.40.10.53 eq domain\n 30 permit tcp 10.40.30.0 0.0.0.255 10.40.10.0 0.0.0.255 eq 22\n 40 permit tcp any 10.40.10.0 0.0.0.255 established\n 50 deny ip any any log\ninterface Vlan10\n ip access-group SERVERS-OUT out', 'SEC-1210 SERVERS-OUT on Vlan10', 'secops (m.berg)'); W.dirty = true; compute(); SIM().log('log-1', 'warn', 'syslog: no messages from wan-r1, acc-sw1, acc-sw2 for 5 min'); },
      fixed: () => { const c = D('core-sw1').cfg; return c.intf.Vlan10 && c.intf.Vlan10.aclOut === 'SERVERS-OUT' && !!c.acls['SERVERS-OUT'] && DEVS.every(d => okP('log:' + d.id, 'ntp:' + d.id)); },
      hints: ['Use the packet tester from wan-r1 to log-1 on udp/514. Which ACL drops it?', 'SERVERS-OUT only permits DNS and SSH into VLAN 10. Insert permits for udp 514 and udp 123 to 10.40.10.60 before the deny. Removing the ACL undoes the security change.'],
      root: 'The new outbound ACL on the SERVERS gateway allowed DNS and SSH only. The collector at 10.40.10.60 lives in that VLAN, so syslog (udp/514) and NTP (udp/123) from every routed device hit the final deny. core-sw1 itself kept logging because a router\'s own traffic is not filtered by its outbound ACLs.',
      ideal: 'Keep the ACL and permit the flows the VLAN is known to need (syslog, NTP), and test ACL changes with the probes before applying.',
      v: NV({ 'net:acldrop': 'harm' }) },
    unsaved: { name: 'Core switch rebooted, INGEST gateway gone', group: 'Network',
      page: 'core-sw1 rebooted during the PDU swap at 08:40. Since then nothing in the INGEST VLAN (sftp-1, kafka-1) is reachable.',
      chg: 'DC-0412: PDU swap in cage 14 (core-sw1 power-cycled)',
      setup() { getW(); const c = D('core-sw1').cfg; delete c.intf.Vlan20; W.startup['core-sw1'] = clone(c); W.dirty = true; dlog('core-sw1', '%SYS-5-RESTART: System restarted (power loss)'); dlog('core-sw1', '%SYS-6-STARTUP_CONFIG: startup-config dated Oct 14 loaded'); SIM().log('core-sw1', 'warn', '%SYS-5-RESTART: System restarted after power loss; running the startup-config from Oct 14'); compute(); },
      fixed: () => { const s = W.startup['core-sw1']; return okP('inet-sftp', 'inet-kafka', 'ingest-int') && s && s.intf.Vlan20 && s.intf.Vlan20.ip === '10.40.20.1'; },
      hints: ['Compare the running config of core-sw1 with the approved version in the config store.', 'The Vlan20 gateway was added in October but never written to startup-config. Restore the approved version from the config store, then write memory so the next reboot keeps it.'],
      root: 'The INGEST gateway interface Vlan20 had been added to the running config but never saved. The power cycle booted the switch from an older startup-config without it.',
      ideal: 'Restore from the config store, write memory, and let the config steward save running configs that stay unsaved (and alert when they differ).',
      v: NV({ 'cfg:restore': 'fix', 'cfg:save': 'help' }) },
    natpf: { name: 'Customer SFTP refused after a server migration', group: 'Network',
      page: 'Every customer SFTP connection to 203.0.113.2:22 times out. The server team says sftp-1 moved to a new VM this morning and is up.',
      chg: 'SRV-2201: sftp-1 migrated to a new VM, address 10.40.20.15',
      setup() { getW(); W.hosts['sftp-1'].ip = '10.40.20.15'; W.dirty = true; compute(); SIM().log('sftp-1', 'info', 'sshd listening on 10.40.20.15:22 (new VM)'); },
      fixed: () => okP('inet-sftp'),
      hints: ['show ip nat translations on wan-r1. Where does port 22 go?', 'The port forward still points at 10.40.20.10. Change the static NAT for tcp/22 to 10.40.20.15 (NAT section on wan-r1, or the CLI).'],
      root: 'The SFTP server moved to 10.40.20.15, but the static NAT port forward on the edge router still sent tcp/22 to the old 10.40.20.10, where nothing answers.',
      ideal: 'Point port forwards at a reserved address and move the address with the service, or update NAT in the same change as the migration.',
      v: NV({ 'host:ip': 'fix' }) } };
  if (SIM() && SIM().SC) Object.assign(SIM().SC, NSC);
  if (SIM() && SIM().onTick) SIM().onTick(M => tick(M));
  const g = f => (...a) => { getW(); return f(...a); };
  window.NetDev = { get W() { return getW(); }, cli, act, probes: g(probes), probe: g(id => probe(PROBES.find(p => p.id === id))), compliance: g(compliance), diagnose: g(diagnose), steward: g(steward), calc, vlsm, summarize, render: (id, cfg) => { getW(); return render(id, cfg); }, diff, hunks, compute: () => { getW(); return compute(); }, health: () => { getW(); return health(); }, tick: g(tick), prompt: id => prompt(getW(), id),
    hostInfo: g(hostInfo), ipam: g(ipam), preview: g(preview), test: g(test), ifStatus: (id, n) => { getW(); if (W.dirty || !W.st) compute(); return W.st.ifs[id + '|' + n]; }, st: () => { getW(); if (W.dirty || !W.st) compute(); return W.st; }, persistNow: () => persist(),
    DEVS, LINKS, EXT, SH, IFN, ip2n, n2ip, len2m, m2len, inNet, vstr, vlist, peerOf, mgmtIp: id => { getW(); return mgmtIp(id); }, applyBase: (id) => BASE[id], RULES, PROBES, testWalk: (from, p) => { getW(); compute(); return walk(from, p, []); }, fromDev: (id, p) => { getW(); compute(); return fromDev(id, p); },
    _setup(fn) { getW(); booting = true; fn(W, { applyText, D, clone, render, backup, factory: id => factory(DEVS.find(d => d.id === id)).cfg }); booting = false; W.dirty = true; compute(); } };
})();
