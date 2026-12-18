// 来源：https://github.com/ecylmz/herdr-hostlight —— mods/hostlight/probe.js
// 本地只改用户可见文案；探测脚本与上游一致。上游无 LICENSE 文件，captain 已拍板照搬。
//
// One POSIX sh run per machine (Linux or macOS), printing key=value lines.
// Sizes are bytes, except gpu memory (MiB, as nvidia-smi gives it).
export const PROBE = `
export LC_ALL=C
if [ "$(uname -s)" = Darwin ]; then
  echo "os=$(sw_vers -productName) $(sw_vers -productVersion)"
  # 上游这里用 sed 's/[^0-9]*\\([0-9]*\\).*/\\1/'，在 BSD sed 下会匹配空组、输出空串，
  # 整个脚本随之报错（exit 127）。改成取 kern.boottime 第 4 个字段，去掉逗号。
  echo "up=$(( $(date +%s) - $(sysctl -n kern.boottime | awk '{gsub(\",\",\"\",\$4); print \$4}') ))"
  echo "cpus=$(sysctl -n hw.ncpu)"
  echo "load=$(sysctl -n vm.loadavg | awk '{print $2}')"
  echo "cpu=$(top -l 2 -n 0 -s 1 | awk '/CPU usage/{v=100-$7} END{print v}')"
  # ponytail: active+wired+compressed approximates Activity Monitor's "Memory Used".
  vm_stat | awk -v ps="$(sysctl -n hw.pagesize)" -v t="$(sysctl -n hw.memsize)" \\
    '/Pages active/{a=$3}/Pages wired/{w=$4}/occupied by compressor/{c=$5} END{print "mem=" (a+w+c)*ps " " t}'
  d=/System/Volumes/Data
else
  echo "os=$( (. /etc/os-release 2>/dev/null; echo "\${PRETTY_NAME:-Linux}") )"
  echo "up=$(cut -d. -f1 /proc/uptime)"
  echo "cpus=$(nproc)"
  echo "load=$(cut -d' ' -f1 /proc/loadavg)"
  a=$(head -1 /proc/stat); sleep 1; b=$(head -1 /proc/stat)
  printf '%s\\n%s\\n' "$a" "$b" | awk '{i=$5+$6; t=0; for(n=2;n<=NF;n++) t+=$n}
    NR==1{i0=i; t0=t} NR==2{print "cpu=" (t>t0 ? 100*(1-(i-i0)/(t-t0)) : 0)}'
  awk '/^MemTotal/{t=$2}/^MemAvailable/{a=$2} END{print "mem=" (t-a)*1024 " " t*1024}' /proc/meminfo
  d=/
fi
df -kP "$d" | awk 'NR==2{print "disk=" $3*1024 " " ($3+$4)*1024}'
# External disks: block devices mounted under /Volumes (macOS) or /media, /run/media, /mnt (Linux).
df -kP | awk 'NR>1 && $1 ~ /^\\/dev\\// { p=$6; for (i=7; i<=NF; i++) p=p " " $i
  if (p ~ /^\\/(Volumes\\/[^.]|media\\/|run\\/media\\/|mnt\\/)/) { n=p; sub(/.*\\//, "", n); print "vol=" $3*1024 " " ($3+$4)*1024 " " n } }'
command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total \\
  --format=csv,noheader,nounits 2>/dev/null | sed 's/^/gpu=/'
true
`;

const pair = (v) => { const [used, total] = v.split(" ").map(Number); return { used, total, pct: total ? (100 * used) / total : 0 }; };

// → { os, up, cpus, load, cpu, mem: {used,total,pct}, disk: {…}, vols: [{name, used,total,pct}], gpus: [{name, util, mem: {…}}] }
export function parse(text) {
  const r = { gpus: [], vols: [] };
  for (const line of text.split("\n")) {
    const i = line.indexOf("=");
    if (i < 1) continue;
    const k = line.slice(0, i), v = line.slice(i + 1).trim();
    if (k === "os") r.os = v;
    else if (k === "up" || k === "cpus" || k === "load" || k === "cpu") r[k] = Number(v);
    else if (k === "mem" || k === "disk") r[k] = pair(v);
    else if (k === "vol") {
      const [used, total, ...name] = v.split(" ");
      r.vols.push({ name: name.join(" "), ...pair(`${used} ${total}`) });
    }
    else if (k === "gpu") {
      const [name, util, used, total] = v.split(",").map((s) => s.trim());
      r.gpus.push({ name, util: Number(util), mem: pair(`${used} ${total}`) });
    }
  }
  return r;
}

export function size(bytes) {
  const u = ["B", "K", "M", "G", "T"];
  let i = 0;
  while (bytes >= 1024 && i < u.length - 1) { bytes /= 1024; i++; }
  return `${bytes >= 10 || i === 0 ? Math.round(bytes) : bytes.toFixed(1)}${u[i]}`;
}

export function uptime(s) {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} 天 ${h} 小时` : h ? `${h} 小时 ${m} 分` : `${m} 分`;
}
