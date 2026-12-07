#!/usr/bin/env bash
# Pasang AI Staff Assistant pada VPS Ubuntu 22.04 / 24.04 (atau Debian 12) dengan satu arahan.
#
#   git clone https://github.com/komasja-admin/staff_assistant.git
#   cd staff_assistant
#   sudo bash scripts/pasang-server.sh
#
# Skrip ini boleh dijalankan semula dengan selamat. Kemas kini versi: sudo bash scripts/kemas-kini.sh
#
# Tanpa soalan (pilihan), tetapkan pemboleh ubah ini:
#   MOD=domain DOMAIN=pejabat.contoh.com    atau    MOD=tailscale [TS_AUTHKEY=tskey-...]
#   MASTER_USER=master MASTER_PASS=... API_KEY=sk-ant-...
#   TANPA_UFW=1   jangan sentuh firewall ufw
#   SIMPAN_ENV=1  kekalkan .env sedia ada tanpa bertanya

set -Eeuo pipefail

APP_USER=stafai
APP_DIR=/opt/staff-assistant
STAGE_DIR=/opt/staff-assistant.baru
OLD_DIR=/opt/staff-assistant.lama
HOME_DIR=/var/lib/staff-assistant
DATA_DIR=$HOME_DIR/data
VENV_DIR=$HOME_DIR/pdfenv
BACKUP_DIR=/var/backups/staff-assistant
CONF=/etc/staff-assistant.conf
SERVICE=staff-assistant
PORT=3000
NODE_BIN=/usr/bin/node
NODE_MAJOR=22

REPO_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
KEMAS_KINI=0
[[ ${1:-} == "--kemas-kini" ]] && KEMAS_KINI=1

# ---------- paparan ----------
if [[ -t 1 ]]; then B=$'\e[1m'; H=$'\e[32m'; K=$'\e[33m'; M=$'\e[31m'; N=$'\e[0m'; else B='' H='' K='' M='' N=''; fi
langkah() { echo; echo "${B}==> $*${N}"; }
ok() { echo "${H}  ✓ $*${N}"; }
amaran() { echo "${K}  ! $*${N}"; }
gagal() { echo "${M}RALAT: $*${N}" >&2; exit 1; }
trap 'echo "${M}Skrip berhenti di baris $LINENO (arahan: $BASH_COMMAND).${N}" >&2' ERR

# ---------- input (dibaca dari terminal walaupun skrip dipaip) ----------
TTY=/dev/tty
tanya() { # tanya "Soalan" [lalai] -> REPLY
  local q=$1 d=${2:-}
  [[ -r $TTY ]] || gagal "Tiada terminal untuk menjawab soalan. Tetapkan pemboleh ubah (lihat atas skrip)."
  if [[ -n $d ]]; then read -r -p "  $q [$d]: " REPLY <"$TTY"; REPLY=${REPLY:-$d}
  else read -r -p "  $q: " REPLY <"$TTY"; fi
}
tanya_rahsia() { # tanya_rahsia "Soalan" -> REPLY (tidak dipaparkan)
  [[ -r $TTY ]] || gagal "Tiada terminal untuk menjawab soalan. Tetapkan pemboleh ubah (lihat atas skrip)."
  read -r -s -p "  $1: " REPLY <"$TTY"; echo >"$TTY"
}
ya() { # ya "Soalan" [Y|n] -> 0 jika ya
  local d=${2:-Y}
  tanya "$1 (y/n)" "$d"
  [[ $REPLY =~ ^[YyJj] ]]
}

sebagai_app() { runuser -u "$APP_USER" -- env HOME="$HOME_DIR" "$@"; }

# ---------- semakan awal ----------
[[ $EUID -eq 0 ]] || gagal "Jalankan dengan sudo: sudo bash scripts/pasang-server.sh"
[[ -f $REPO_DIR/package.json && -f $REPO_DIR/scripts/pdf_tukar.py ]] || gagal "Jalankan skrip ini dari dalam folder repo staff_assistant."
command -v apt-get >/dev/null || gagal "Skrip ini untuk Ubuntu / Debian sahaja."
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

if [[ $KEMAS_KINI -eq 1 ]]; then
  [[ -f $CONF && -f $APP_DIR/.env ]] || gagal "Sistem belum dipasang. Jalankan dahulu: sudo bash scripts/pasang-server.sh"
  # shellcheck source=/dev/null
  source "$CONF"
else
  # shellcheck source=/dev/null
  . /etc/os-release
  case "${ID:-}" in
    ubuntu|debian) ;;
    *) amaran "Sistem operasi ${PRETTY_NAME:-tidak dikenali} belum diuji. Disyorkan Ubuntu 24.04." ;;
  esac
fi

# =====================================================================
# 1. Soalan (pemasangan pertama sahaja)
# =====================================================================
ENV_FILE=$APP_DIR/.env
TULIS_ENV=1
[[ $KEMAS_KINI -eq 1 ]] && TULIS_ENV=0
if [[ $KEMAS_KINI -eq 0 ]]; then
  echo "${B}Pemasangan AI Staff Assistant${N}"
  echo "Folder aplikasi: $APP_DIR   Data: $DATA_DIR"

  MOD=${MOD:-}
  DOMAIN=${DOMAIN:-}
  if [[ -z $MOD && -f $CONF ]]; then
    read -r lama_mod lama_domain <<<"$(
      # shellcheck source=/dev/null
      . "$CONF"; echo "${MOD:-} ${DOMAIN:-}"
    )"
    if [[ -n ${lama_mod:-} ]] && ya "Pemasangan sedia ada guna mod '$lama_mod${lama_domain:+ ($lama_domain)}'. Kekalkan?" Y; then
      MOD=$lama_mod; DOMAIN=${lama_domain:-}
    fi
  fi
  if [[ -z $MOD ]]; then
    langkah "Cara buka sistem"
    echo "  1) Domain / subdomain sendiri dengan HTTPS (cth pejabat.contoh.com). Boleh buka dari mana-mana pelayar."
    echo "  2) Tailscale (tanpa domain). Hanya peranti yang log masuk akaun Tailscale kau boleh buka."
    tanya "Pilih 1 atau 2" "1"
    case $REPLY in 1) MOD=domain ;; 2) MOD=tailscale ;; *) gagal "Pilihan tidak sah: $REPLY" ;; esac
  fi
  [[ $MOD == domain || $MOD == tailscale ]] || gagal "MOD mesti 'domain' atau 'tailscale'."

  if [[ $MOD == domain ]]; then
    if [[ -z $DOMAIN ]]; then
      echo "  Pastikan rekod DNS jenis A untuk domain ini sudah menghala ke IP server ini."
      tanya "Domain (cth pejabat.contoh.com)"
      DOMAIN=$REPLY
    fi
    DOMAIN=${DOMAIN,,}; DOMAIN=${DOMAIN#http://}; DOMAIN=${DOMAIN#https://}; DOMAIN=${DOMAIN%%/*}
    [[ $DOMAIN =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || gagal "Domain tidak sah: $DOMAIN"
  else
    DOMAIN=
  fi

  if [[ -f $ENV_FILE ]]; then
    if [[ ${SIMPAN_ENV:-} == 1 ]] || ya "Tetapan (.env) sedia ada dijumpai. Kekalkan kata laluan dan kunci API sedia ada?" Y; then
      TULIS_ENV=0
    fi
  fi

  if [[ $TULIS_ENV -eq 1 ]]; then
    langkah "Akaun Master"
    MASTER_USER=${MASTER_USER:-}
    if [[ -z $MASTER_USER ]]; then tanya "Nama pengguna" "master"; MASTER_USER=$REPLY; fi
    [[ $MASTER_USER =~ ^[A-Za-z0-9._-]{3,32}$ ]] || gagal "Nama pengguna hanya huruf, nombor, . _ - (3 hingga 32 aksara)."
    MASTER_PASS=${MASTER_PASS:-}
    while [[ -z $MASTER_PASS ]]; do
      tanya_rahsia "Kata laluan (sekurang-kurangnya 10 aksara)"; local_pw=$REPLY
      if [[ ${#local_pw} -lt 10 ]]; then amaran "Terlalu pendek."; continue; fi
      tanya_rahsia "Ulang kata laluan"
      if [[ $REPLY != "$local_pw" ]]; then amaran "Tidak sama. Cuba lagi."; continue; fi
      MASTER_PASS=$local_pw
    done
    unset local_pw
    [[ ${#MASTER_PASS} -ge 10 ]] || gagal "Kata laluan mesti sekurang-kurangnya 10 aksara."

    langkah "Kunci API Claude"
    API_KEY=${API_KEY:-}
    if [[ -z $API_KEY ]]; then
      echo "  Dapatkan di https://platform.claude.com (Settings > API Keys). Biar kosong untuk isi kemudian."
      tanya_rahsia "ANTHROPIC_API_KEY"; API_KEY=$REPLY
    fi
    API_KEY=$(printf '%s' "$API_KEY" | tr -d '[:space:]')
    [[ $API_KEY =~ ^[A-Za-z0-9_-]*$ ]] || gagal "Kunci API mengandungi aksara yang tidak dijangka."
    if [[ -z $API_KEY ]]; then amaran "Tiada kunci API. Staf AI tidak akan menjawab sehingga ANTHROPIC_API_KEY diisi dalam $ENV_FILE."
    elif [[ $API_KEY != sk-ant-* ]]; then amaran "Kunci API biasanya bermula dengan sk-ant-. Teruskan juga."; fi
  fi

  if [[ -n $DOMAIN && -z ${LANGKAU_DNS:-} ]]; then
    langkah "Semak DNS $DOMAIN"
    IP_SERVER=$(curl -4 -fsS --max-time 10 https://api.ipify.org 2>/dev/null || true)
    IP_DOMAIN=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1{print $1}' || true)
    if [[ -n $IP_SERVER && $IP_SERVER == "$IP_DOMAIN" ]]; then
      ok "$DOMAIN menghala ke server ini ($IP_SERVER)."
    else
      amaran "$DOMAIN menghala ke '${IP_DOMAIN:-tiada}', tetapi IP server ini '${IP_SERVER:-tidak diketahui}'."
      echo "  Tambah rekod A: $DOMAIN -> ${IP_SERVER:-IP server} di panel DNS domain kau."
      echo "  Sijil HTTPS hanya akan berjaya selepas DNS betul (Caddy akan cuba semula sendiri)."
      ya "Teruskan juga?" Y || exit 1
    fi
  fi
fi

# =====================================================================
# 2. Pakej sistem (pemasangan pertama sahaja)
# =====================================================================
if [[ $KEMAS_KINI -eq 0 ]]; then
  langkah "Swap (elak kehabisan memori semasa build)"
  MEM_MB=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)
  if [[ $MEM_MB -lt 3000 && -z $(swapon --noheadings 2>/dev/null) ]]; then
    if [[ ! -f /swapfile ]]; then
      fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
      chmod 600 /swapfile
      mkswap /swapfile >/dev/null
    fi
    swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
    ok "Swap 2 GB dihidupkan (RAM ${MEM_MB} MB)."
  else
    ok "Tidak perlu (RAM ${MEM_MB} MB)."
  fi

  langkah "Pakej sistem (LibreOffice, Python, fon). Ini mengambil masa beberapa minit."
  apt-get update -q
  apt-get install -y -q --no-install-recommends \
    ca-certificates curl gnupg git rsync sqlite3 cron ufw build-essential \
    python3 python3-venv python3-pip \
    libreoffice-core libreoffice-writer libreoffice-calc libreoffice-impress \
    fonts-liberation fonts-liberation2 fonts-dejavu-core fonts-crosextra-carlito fonts-crosextra-caladea
  ok "Pakej sistem sedia."

  langkah "Node.js $NODE_MAJOR"
  nod_major=0
  [[ -x $NODE_BIN ]] && nod_major=$("$NODE_BIN" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
  if [[ $nod_major -lt $NODE_MAJOR ]]; then
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null
    apt-get install -y -q nodejs
  fi
  ok "Node $("$NODE_BIN" -v)"

  if [[ $MOD == domain ]]; then
    langkah "Caddy (HTTPS automatik)"
    if ! command -v caddy >/dev/null; then
      apt-get install -y -q debian-keyring debian-archive-keyring apt-transport-https
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' |
        gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' >/etc/apt/sources.list.d/caddy-stable.list
      chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
      apt-get update -q
      apt-get install -y -q caddy
    fi
    ok "$(caddy version | awk '{print "Caddy " $1}')"
  else
    langkah "Tailscale"
    if ! command -v tailscale >/dev/null; then
      curl -fsSL https://tailscale.com/install.sh | sh
    fi
    systemctl enable --now tailscaled >/dev/null 2>&1 || true
    if ! tailscale status >/dev/null 2>&1; then
      if [[ -n ${TS_AUTHKEY:-} ]]; then
        tailscale up --authkey "$TS_AUTHKEY"
      else
        echo "  Buka pautan yang dipaparkan di bawah dan log masuk akaun Tailscale kau untuk sambungkan server ini."
        tailscale up
      fi
    fi
    ok "Tailscale bersambung ($(tailscale ip -4 | head -1))."
    if systemctl is-active --quiet caddy 2>/dev/null && grep -qs "reverse_proxy 127.0.0.1:$PORT" /etc/caddy/Caddyfile; then
      amaran "Caddy dari pemasangan mod domain masih berjalan. Matikan dengan: sudo systemctl disable --now caddy"
    fi
  fi

  langkah "Pengguna sistem dan folder"
  if ! id "$APP_USER" >/dev/null 2>&1; then
    useradd --system --home-dir "$HOME_DIR" --create-home --shell /usr/sbin/nologin "$APP_USER"
  fi
  install -d -o "$APP_USER" -g "$APP_USER" -m 750 "$HOME_DIR" "$DATA_DIR"
  install -d -o root -g root -m 700 "$BACKUP_DIR"
  ok "Pengguna '$APP_USER', data di $DATA_DIR"

  cat >"$CONF" <<EOF
# Dijana oleh scripts/pasang-server.sh. Dibaca oleh kemas-kini.sh.
MOD=$MOD
DOMAIN=$DOMAIN
EOF
fi

# =====================================================================
# 3. Fail .env
# =====================================================================
set_env() { # set_env KUNCI NILAI  (ganti baris sedia ada atau tambah)
  local k=$1 v=$2 tmp
  tmp=$(mktemp)
  if grep -q "^$k=" "$ENV_FILE_BARU"; then
    K="$k" V="$v" awk 'BEGIN{k=ENVIRON["K"]; v=ENVIRON["V"]} index($0, k"=")==1 {print k"="v; next} {print}' "$ENV_FILE_BARU" >"$tmp"
  else
    cat "$ENV_FILE_BARU" >"$tmp"; printf '%s=%s\n' "$k" "$v" >>"$tmp"
  fi
  cat "$tmp" >"$ENV_FILE_BARU"; rm -f "$tmp"
}

ENV_FILE_BARU=$(mktemp)
trap 'rm -f "$ENV_FILE_BARU"' EXIT
chmod 600 "$ENV_FILE_BARU"
if [[ $TULIS_ENV -eq 1 ]]; then
  cat >"$ENV_FILE_BARU" <<EOF
# Dijana oleh scripts/pasang-server.sh. Mulakan semula selepas mengubah: sudo systemctl restart $SERVICE

ANTHROPIC_API_KEY=$API_KEY
ANTHROPIC_MODEL=claude-opus-5-5
ANTHROPIC_EFFORT=medium

MASTER_USERNAME=$MASTER_USER
MASTER_PASSWORD_HASH=
SESSION_SECRET=$(openssl rand -hex 32)
EOF
else
  cat "$ENV_FILE" >"$ENV_FILE_BARU"
fi
# Tetapan server sentiasa diselaraskan dengan pemasangan ini.
if [[ ${MOD:-} == domain ]]; then set_env COOKIE_SECURE true; else set_env COOKIE_SECURE false; fi
set_env DATA_DIR "$DATA_DIR"
set_env SOFFICE_PATH /usr/bin/soffice
set_env PYTHON_PATH "$VENV_DIR/bin/python"

# =====================================================================
# 4. Bina versi baru di folder berasingan (versi lama terus berjalan jika gagal)
# =====================================================================
langkah "Salin kod dan bina aplikasi (2 hingga 5 minit)"
rm -rf "$STAGE_DIR"
install -d -o "$APP_USER" -g "$APP_USER" "$STAGE_DIR"
rsync -a --delete \
  --exclude /.git --exclude /node_modules --exclude /.next --exclude /data \
  --exclude /.env --exclude '/.env.*' --exclude '*.tsbuildinfo' \
  "$REPO_DIR"/ "$STAGE_DIR"/
chown -R "$APP_USER:$APP_USER" "$STAGE_DIR"

# =====================================================================
# Penukar PDF (Python venv + pdf2docx)
# =====================================================================
langkah "Penukar PDF (pdf2docx)"
if [[ ! -x $VENV_DIR/bin/python ]]; then
  sebagai_app python3 -m venv "$VENV_DIR"
fi
if ! sebagai_app "$VENV_DIR/bin/python" "$STAGE_DIR/scripts/pdf_tukar.py" semak >/dev/null 2>&1; then
  if ! sebagai_app "$VENV_DIR/bin/pip" install -q --disable-pip-version-check --upgrade pip pdf2docx; then
    amaran "pdf2docx gagal dipasang. PDF ke Word/Excel dimatikan; fungsi lain tidak terjejas."
  fi
fi
if sebagai_app "$VENV_DIR/bin/python" "$STAGE_DIR/scripts/pdf_tukar.py" semak >/dev/null 2>&1; then ok "pdf2docx sedia."; fi

cd "$STAGE_DIR"
sebagai_app npm ci --no-audit --no-fund --loglevel=error
ok "Pakej npm dipasang."

if [[ $TULIS_ENV -eq 1 ]]; then
  # Hash bcrypt (kos 12). Kata laluan dihantar melalui pemboleh ubah persekitaran, bukan argumen.
  # Next.js mengembangkan "$" dalam .env, jadi setiap "$" ditulis sebagai "\$".
  HASH=$(PW="$MASTER_PASS" runuser -u "$APP_USER" -- env HOME="$HOME_DIR" "$NODE_BIN" -e \
    'const b=require("bcryptjs");process.stdout.write(b.hashSync(process.env.PW,12).replace(/\$/g,"\\$"))')
  # shellcheck disable=SC2016  # \$2 ialah teks literal hash bcrypt
  [[ $HASH == '\$2'* ]] || gagal "Gagal menjana hash kata laluan."
  set_env MASTER_PASSWORD_HASH "$HASH"
  unset MASTER_PASS HASH
fi
install -o "$APP_USER" -g "$APP_USER" -m 600 "$ENV_FILE_BARU" "$STAGE_DIR/.env"
rm -f "$ENV_FILE_BARU"

export NEXT_TELEMETRY_DISABLED=1
sebagai_app NEXT_TELEMETRY_DISABLED=1 npm run build --silent || gagal "Build gagal. Versi yang sedang berjalan (jika ada) tidak diubah."
ok "Build siap."
cd /

# =====================================================================
# 5. Perkhidmatan systemd
# =====================================================================
if [[ ${MOD:-} == tailscale ]]; then HOST=0.0.0.0; else HOST=127.0.0.1; fi
UNIT=/etc/systemd/system/$SERVICE.service
cat >"$UNIT.baru" <<EOF
[Unit]
Description=AI Staff Assistant
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=NEXT_TELEMETRY_DISABLED=1
Environment=HOME=$HOME_DIR
ExecStart=$NODE_BIN node_modules/next/dist/bin/next start -H $HOST -p $PORT
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF
mv "$UNIT.baru" "$UNIT"
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1

sihat() { # tunggu sehingga 90 saat untuk halaman log masuk

  for _ in $(seq 1 45); do
    if curl -fs -o /dev/null --max-time 5 "http://127.0.0.1:$PORT/login"; then return 0; fi
    sleep 2
  done
  return 1
}

langkah "Mulakan versi baru"
systemctl stop "$SERVICE" 2>/dev/null || true
rm -rf "$OLD_DIR"
[[ -d $APP_DIR ]] && mv "$APP_DIR" "$OLD_DIR"
mv "$STAGE_DIR" "$APP_DIR"
systemctl start "$SERVICE"
if sihat; then
  rm -rf "$OLD_DIR"
  ok "Aplikasi berjalan."
else
  echo "${M}Versi baru gagal dimulakan. Log terakhir:${N}" >&2
  journalctl -u "$SERVICE" -n 30 --no-pager >&2 || true
  if [[ -d $OLD_DIR ]]; then
    systemctl stop "$SERVICE" || true
    rm -rf "$APP_DIR"; mv "$OLD_DIR" "$APP_DIR"
    systemctl start "$SERVICE" || true
    if sihat; then gagal "Versi lama dipulihkan dan sedang berjalan. Data tidak terjejas."; fi
    gagal "Versi lama dipulihkan tetapi juga gagal dimulakan. Semak log: sudo journalctl -u $SERVICE -n 100"
  fi
  gagal "Semak log: sudo journalctl -u $SERVICE -n 100"
fi

# =====================================================================
# 6. Caddy, firewall dan backup (pemasangan pertama sahaja)
# =====================================================================
if [[ $KEMAS_KINI -eq 0 ]]; then
  if [[ $MOD == domain ]]; then
    langkah "Caddy untuk $DOMAIN"
    CADDYFILE=/etc/caddy/Caddyfile
    if [[ -f $CADDYFILE ]] && ! grep -q "Dijana oleh scripts/pasang-server.sh" "$CADDYFILE" &&
      grep -qv '^\s*\(#\|$\)' "$CADDYFILE" && ! grep -q '^:80' "$CADDYFILE"; then
      cp "$CADDYFILE" "$CADDYFILE.sebelum-staff-assistant"
      amaran "Caddyfile lama disimpan sebagai $CADDYFILE.sebelum-staff-assistant"
    fi
    cat >"$CADDYFILE" <<EOF
# Dijana oleh scripts/pasang-server.sh
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:$PORT {
		# Jawapan staf AI distrim; jangan tahan dalam penimbal.
		flush_interval -1
	}
}
EOF
    caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null 2>&1 || gagal "Caddyfile tidak sah."
    systemctl enable caddy >/dev/null 2>&1
    systemctl reload caddy 2>/dev/null || systemctl restart caddy
    ok "Caddy dikonfigurasi. Sijil HTTPS diminta secara automatik."
  fi

  if [[ -n ${TANPA_UFW:-} && $MOD == tailscale ]]; then
    amaran "TANPA_UFW: port $PORT terbuka kepada semua. Pastikan firewall penyedia VPS menyekatnya."
  fi
  if [[ -z ${TANPA_UFW:-} ]]; then
    langkah "Firewall (ufw)"
    SSH_PORTS=$(sshd -T 2>/dev/null | awk '$1=="port"{print $2}' | sort -u || true)
    [[ -n $SSH_PORTS ]] || SSH_PORTS=22
    for p in $SSH_PORTS; do ufw allow "$p/tcp" comment 'SSH' >/dev/null; done
    if [[ $MOD == domain ]]; then
      ufw allow 80/tcp comment 'HTTP (Caddy)' >/dev/null
      ufw allow 443/tcp comment 'HTTPS (Caddy)' >/dev/null
    else
      ufw allow in on tailscale0 to any port "$PORT" proto tcp comment 'Staff Assistant via Tailscale' >/dev/null
    fi
    ufw default deny incoming >/dev/null
    ufw --force enable >/dev/null
    ok "Dibuka: SSH ($(echo "$SSH_PORTS" | tr '\n' ' ' | xargs))$([[ $MOD == domain ]] && echo ', 80, 443' || echo ", $PORT melalui Tailscale sahaja")."
  fi

  langkah "Backup harian"
  cat >/etc/cron.daily/staff-assistant-backup <<EOF
#!/bin/sh
# Dijana oleh scripts/pasang-server.sh. Backup harian data AI Staff Assistant, simpan 14 hari.
set -e
DATA=$DATA_DIR
DEST=$BACKUP_DIR
TARIKH=\$(date +%F)
TMP=\$(mktemp -d)
trap 'rm -rf "\$TMP"' EXIT
mkdir -p "\$DEST"
chmod 700 "\$DEST"
if [ -f "\$DATA/staf-ai.db" ]; then
  sqlite3 "\$DATA/staf-ai.db" ".backup '\$TMP/staf-ai.db'"
fi
tar -czf "\$DEST/staff-assistant-\$TARIKH.tar.gz" -C "\$TMP" . \
  -C "\$DATA" --exclude=staf-ai.db --exclude='staf-ai.db-*' .
chmod 600 "\$DEST/staff-assistant-\$TARIKH.tar.gz"
find "\$DEST" -name 'staff-assistant-*.tar.gz' -mtime +13 -delete
EOF
  chmod 755 /etc/cron.daily/staff-assistant-backup
  ok "Setiap hari ke $BACKUP_DIR (14 hari terakhir disimpan)."
fi

# =====================================================================
# Selesai
# =====================================================================
echo
echo "${H}${B}Siap.${N}"
if [[ ${MOD:-} == domain ]]; then
  echo "  Buka:  ${B}https://$DOMAIN${N}"
  echo "  (Jika HTTPS belum berfungsi, semak DNS dan pastikan port 80/443 dibuka di panel firewall penyedia VPS.)"
else
  TS_IP=$(tailscale ip -4 2>/dev/null | head -1 || true)
  TS_NAMA=$(tailscale status --json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' 2>/dev/null || true)
  [[ -n $TS_NAMA ]] && echo "  Buka:  ${B}http://$TS_NAMA:$PORT${N}"
  [[ -n $TS_IP ]] && echo "  atau:  ${B}http://$TS_IP:$PORT${N}"
  echo "  (Pasang Tailscale di PC / telefon dan log masuk akaun yang sama.)"
fi
if [[ $KEMAS_KINI -eq 0 ]]; then
  if [[ $TULIS_ENV -eq 1 ]]; then echo "  Log masuk: ${B}$MASTER_USER${N} dengan kata laluan yang kau tetapkan tadi."
  else echo "  Log masuk dengan nama pengguna dan kata laluan sedia ada."; fi
fi
echo
echo "  Tetapan:      sudo nano $APP_DIR/.env   (kemudian: sudo systemctl restart $SERVICE)"
echo "  Log:          sudo journalctl -u $SERVICE -f"
echo "  Kemas kini:   cd $REPO_DIR && sudo bash scripts/kemas-kini.sh"
