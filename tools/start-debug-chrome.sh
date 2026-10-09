#!/bin/bash
# tools/start-debug-chrome.sh: start ONE Chrome for the dy tool, with remote debugging on a port and a profile directory of its own.
#
# What it starts: Chrome with --remote-debugging-port=<port> (default 9222), --remote-allow-origins=* and a DEDICATED --user-data-dir (default: the Chrome-Debug
# folder next to Chrome's own on macOS, ${XDG_CONFIG_HOME:-~/.config}/google-chrome-debug on Linux), plus --no-first-run and --no-default-browser-check so a brand-new
# profile does not stop at Chrome's first-run pages. Chrome is started in the background, detached from this terminal, and this script says when the port answers
# (it waits for that 20 s by default, --wait <seconds> changes it).
#
# What it never does: it stops nothing and closes nothing, so another Chrome (the one you browse with, or a debug Chrome that is already running) is left as it is. It
# copies no profile, reads no cookie, history or password store, and makes nothing but the profile folder it is asked for: an empty folder, mode 0700 (and, because it
# uses mkdir -p, the folders above it when they are missing, with the permissions the user's umask gives). It refuses, and starts nothing, when:
#   - the port already has a listener (it says which process holds it), or
#   - the profile folder is already open in a running Chrome (a second Chrome would only hand its window to the first and the port would not open), or
#   - the profile folder is one of Chrome's own default data folders (or holds one): Chrome ignores the debugging port there, and it is your day-to-day profile. The folders
#     are compared without regard to letter case: the disk on macOS ignores it by default, so "library/application support/google/chrome" is Chrome's folder there. (On a Linux disk
#     that tells the cases apart this also refuses a folder that only looks like Chrome's, such as "Google-Chrome"; that costs one more name to choose, where the other way
#     round a case-insensitive disk would let Chrome's own folder through.)
# The port is looked at with lsof (or ss), which read the kernel's socket table; with neither, node tries to bind it on 127.0.0.1 (that says the port is taken, not by whom). The
# script never connects to the port.
#
# --print is the rehearsal: it runs every check, prints what would be started and exits with the status a real run would have, without creating or starting anything.
#
# Exit status: 0 started (or --print found nothing against it), 1 refused (port or profile in use), 2 bad arguments or no Chrome found, 3 started but the port never answered.
# Written for bash 3.2 (the bash macOS ships). Tested through --print and, for the real start, with stand-in programs in place of Chrome (test/start-debug-chrome.test.mjs); no
# browser is started by any test.

PROG=$(basename "$0")
ROOT=$(cd "$(dirname "$0")/.." 2>/dev/null && pwd -P)
DEFAULT_PORT=9222
DEFAULT_WAIT=20

usage() {
    cat <<'EOF'
usage: tools/start-debug-chrome.sh [--print] [--port <n>] [--user-data-dir <dir>] [--chrome <executable>] [--wait <seconds>]

Starts a Chrome for the dy tool: --remote-debugging-port, --remote-allow-origins=* and a profile folder of its own.

  --print                 rehearsal: run every check, print what would be started, start and create nothing
  --port <n>              the debugging port, 1024-65535 (default 9222; any other port needs DY_CDP_ENDPOINT=http://127.0.0.1:<n> for dy)
  --user-data-dir <dir>   the profile folder, an absolute path (default: ~/Library/Application Support/Google/Chrome-Debug on macOS,
                          ${XDG_CONFIG_HOME:-~/.config}/google-chrome-debug on Linux). Made empty, mode 0700, when missing (with the folders above it).
  --chrome <executable>   the Chrome to run (default: /Applications/Google Chrome.app on macOS; google-chrome, chromium ... on the PATH on Linux)
  --wait <seconds>        how long to wait for the port to have a listener once Chrome is started, 1-600 (default 20)
  -h, --help              this text

Refuses (starts nothing) when the port has a listener, when the profile folder is open in a running Chrome, or when the profile folder is a default Chrome
data folder or holds one (letter case is not told apart). Stops and closes nothing, copies no profile, never connects to the port.
Exit status: 0 started, 1 refused, 2 bad arguments or no Chrome, 3 started but the port never answered.
EOF
}

die_usage() {
    echo "$PROG: $*" >&2
    echo "Try: $PROG --help" >&2
    exit 2
}

# ---------------------------------------------------------------------------------------------------------------------------------------------------------------
# arguments

PRINT=0
PORT=$DEFAULT_PORT
WAIT=$DEFAULT_WAIT
DIR=""
DIR_GIVEN=0
CHROME=""
while [ $# -gt 0 ]; do
    case $1 in
        -h|--help) usage; exit 0 ;;
        --print) PRINT=1; shift ;;
        --port) [ $# -ge 2 ] || die_usage "--port needs a value"; PORT=$2; shift 2 ;;
        --port=*) PORT=${1#--port=}; shift ;;
        --wait) [ $# -ge 2 ] || die_usage "--wait needs a value"; WAIT=$2; shift 2 ;;
        --wait=*) WAIT=${1#--wait=}; shift ;;
        --user-data-dir) [ $# -ge 2 ] || die_usage "--user-data-dir needs a value"; DIR=$2; DIR_GIVEN=1; shift 2 ;;
        --user-data-dir=*) DIR=${1#--user-data-dir=}; DIR_GIVEN=1; shift ;;
        --chrome) [ $# -ge 2 ] || die_usage "--chrome needs a value"; CHROME=$2; shift 2 ;;
        --chrome=*) CHROME=${1#--chrome=}; shift ;;
        *) die_usage "unknown argument: $1" ;;
    esac
done

case $PORT in
    ''|*[!0-9]*) die_usage "--port must be a whole number from 1024 to 65535 (got \"$PORT\")" ;;
esac
[ ${#PORT} -le 5 ] || die_usage "--port must be from 1024 to 65535"
PORT=$((10#$PORT))
if [ "$PORT" -lt 1024 ] || [ "$PORT" -gt 65535 ]; then
    die_usage "--port must be from 1024 to 65535 (got $PORT)"
fi

case $WAIT in
    ''|*[!0-9]*) die_usage "--wait must be a whole number of seconds from 1 to 600 (got \"$WAIT\")" ;;
esac
[ ${#WAIT} -le 3 ] || die_usage "--wait must be a whole number of seconds from 1 to 600 (got \"$WAIT\")"
WAIT=$((10#$WAIT))
if [ "$WAIT" -lt 1 ] || [ "$WAIT" -gt 600 ]; then
    die_usage "--wait must be a whole number of seconds from 1 to 600 (got $WAIT)"
fi

OS=$(uname -s 2>/dev/null)
case $OS in
    Darwin|Linux) ;;
    *) [ -n "$CHROME" ] && [ "$DIR_GIVEN" = 1 ] || die_usage "this script knows macOS and Linux (this is \"$OS\"); give both --chrome and --user-data-dir" ;;
esac

if [ -z "${HOME:-}" ]; then
    die_usage "HOME is not set"
fi
command -v tr >/dev/null 2>&1 || die_usage "tr is not installed (the comparison of folder names needs it)"

# ---------------------------------------------------------------------------------------------------------------------------------------------------------------
# paths

# The physical absolute path of $1: symbolic links resolved, letter case as given (pwd -P does not look the disk up, so it does not tell how the disk spells a name;
# the comparison against Chrome's own folders below is made without regard to case instead). What does not exist yet is resolved through its nearest existing parent
# and the rest is appended as given.
physical() {
    local p=$1 rest="" top
    while [ ! -d "$p" ]; do
        case $p in
            ""|.|/) break ;;
        esac
        rest="/$(basename "$p")$rest"
        p=$(dirname "$p")
    done
    top=$(cd "$p" 2>/dev/null && pwd -P) || top=$p
    [ "$top" = "/" ] && top=""
    if [ -z "$top$rest" ]; then echo "/"; else echo "$top$rest"; fi
}

if [ "$DIR_GIVEN" = 0 ]; then
    case $OS in
        Darwin) DIR="$HOME/Library/Application Support/Google/Chrome-Debug" ;;
        *) DIR="${XDG_CONFIG_HOME:-$HOME/.config}/google-chrome-debug" ;;
    esac
fi
[ -n "$DIR" ] || die_usage "--user-data-dir is empty"
case $DIR in
    /*) ;;
    *) die_usage "--user-data-dir must be an absolute path (got \"$DIR\")" ;;
esac
if [ -e "$DIR" ] && [ ! -d "$DIR" ]; then
    die_usage "--user-data-dir exists and is not a folder: $DIR"
fi
DIR=$(physical "$DIR")
DIR=${DIR%/}

# Chrome's own default data folders: never used, never held inside the folder given, never inside it. On Linux Chrome keeps its data under $XDG_CONFIG_HOME when that
# names an absolute folder, and under ~/.config otherwise; both are listed.
default_dirs() {
    local name base
    case $OS in
        Darwin)
            for name in "Google/Chrome" "Google/Chrome Beta" "Google/Chrome Dev" "Google/Chrome Canary" "Chromium"; do
                physical "$HOME/Library/Application Support/$name"
            done ;;
        *)
            for base in "$HOME/.config" "${XDG_CONFIG_HOME:-}"; do
                case $base in
                    /*)
                        for name in google-chrome google-chrome-beta google-chrome-unstable chromium; do
                            physical "$base/$name"
                        done ;;
                esac
            done
            physical "$HOME/snap/chromium/common/chromium" ;;
    esac
}

# $1 in lower case (ASCII letters; the names Chrome uses are ASCII). The paths are compared in this form: the disk on macOS ignores letter case by default, so two
# spellings that differ only in case are one folder there, and physical() leaves the case as it was typed.
fold() {
    printf '%s' "$1" | LC_ALL=C tr 'A-Z' 'a-z'
}

here=$(fold "$DIR/")
while IFS= read -r other; do
    other=${other%/}
    there=$(fold "$other/")
    case "$here" in
        "$there"*) die_usage "--user-data-dir is, or lies inside, Chrome's own data folder ($other): that is your day-to-day profile, and Chrome ignores the debugging port there. Use a folder of its own." ;;
    esac
    case "$there" in
        "$here"*) die_usage "--user-data-dir (${DIR:-/}) holds Chrome's own data folder ($other): use a folder of its own." ;;
    esac
done <<EOF
$(default_dirs)
EOF

# ---------------------------------------------------------------------------------------------------------------------------------------------------------------
# the Chrome to run

if [ -n "$CHROME" ]; then
    if [ ! -f "$CHROME" ] || [ ! -x "$CHROME" ]; then
        die_usage "--chrome is not an executable file: $CHROME"
    fi
else
    case $OS in
        Darwin)
            for candidate in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "$HOME/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; do
                if [ -f "$candidate" ] && [ -x "$candidate" ]; then CHROME=$candidate; break; fi
            done ;;
        *)
            for candidate in google-chrome google-chrome-stable chromium chromium-browser; do
                found=$(command -v "$candidate" 2>/dev/null)
                if [ -n "$found" ]; then CHROME=$found; break; fi
            done ;;
    esac
    [ -n "$CHROME" ] || die_usage "no Chrome found; install Google Chrome or give --chrome <path to the executable>"
fi

# ---------------------------------------------------------------------------------------------------------------------------------------------------------------
# who holds the port: lsof, else ss, else a bind test with node (it can say the port is taken, not by whom). Nothing here connects to the port.

# Prints one "pid<TAB>command<TAB>user" line per listener. Returns 0 when it could look (no line = nobody listens), 1 when it could not.
port_holders() {
    local port=$1 line pid="" cmd="" user=""
    if command -v lsof >/dev/null 2>&1; then
        while IFS= read -r line; do
            case $line in
                p*) if [ -n "$pid" ]; then printf '%s\t%s\t%s\n' "$pid" "$cmd" "$user"; fi; pid=${line#p}; cmd=""; user="" ;;
                c*) cmd=${line#c} ;;
                L*) user=${line#L} ;;
            esac
        done <<EOF
$(lsof +c 0 -nP -iTCP:"$port" -sTCP:LISTEN -FpcL 2>/dev/null)
EOF
        if [ -n "$pid" ]; then printf '%s\t%s\t%s\n' "$pid" "$cmd" "$user"; fi
        return 0
    fi
    if command -v ss >/dev/null 2>&1; then
        local name_mark='users:(("' pid_mark='pid='
        while IFS= read -r line; do
            case $line in
                *LISTEN*)
                    cmd=""; pid=""
                    case $line in
                        *"$name_mark"*) cmd=${line#*"$name_mark"}; cmd=${cmd%%\"*} ;;
                    esac
                    case $line in
                        *"$pid_mark"*) pid=${line#*"$pid_mark"}; pid=${pid%%[!0-9]*} ;;
                    esac
                    printf '%s\t%s\t%s\n' "${pid:-?}" "${cmd:-?}" "?" ;;
            esac
        done <<EOF
$(ss -H -ltnp "sport = :$port" 2>/dev/null)
EOF
        return 0
    fi
    return 1
}

# 0 = the port is taken, 1 = free, 2 = could not tell. Used when port_holders cannot look.
port_taken_by_bind_test() {
    command -v node >/dev/null 2>&1 || return 2
    node -e 'const s=require("net").createServer();s.once("error",()=>process.exit(3));s.listen(Number(process.argv[1]),"127.0.0.1",()=>s.close(()=>process.exit(0)))' "$1" >/dev/null 2>&1
    case $? in
        0) return 1 ;;
        3) return 0 ;;
        *) return 2 ;;
    esac
}

PORT_STATE="free"
REFUSAL=""
holders=$(port_holders "$PORT")
looked=$?
if [ "$looked" = 0 ]; then
    if [ -n "$holders" ]; then
        PORT_STATE="in use"
        who=""
        while IFS="$(printf '\t')" read -r pid cmd user; do
            [ -n "$pid" ] || continue
            who="$who${who:+; }$cmd (pid $pid, user $user)"
        done <<EOF
$holders
EOF
        REFUSAL="port $PORT already has a listener: $who. Nothing was started and nothing was touched. If that is your debug Chrome, you do not need this script: run  node \"$ROOT/bin/dy.mjs\" doctor.  Otherwise pick another port with --port <n>, or close that program yourself."
    fi
else
    port_taken_by_bind_test "$PORT"
    case $? in
        0) PORT_STATE="in use, and the holder cannot be named: neither lsof nor ss is installed"
           REFUSAL="port $PORT is already in use, by a program that could not be named (neither lsof nor ss is installed). Nothing was started. Pick another port with --port <n>, or close that program yourself." ;;
        1) PORT_STATE="free, checked by binding it on 127.0.0.1" ;;
        *) PORT_STATE="not checked: no lsof, ss or node" ;;
    esac
fi

# ---------------------------------------------------------------------------------------------------------------------------------------------------------------
# is the profile folder open in a running Chrome? Chrome keeps SingletonLock there, a link whose target is "<host>-<pid>".

PROFILE_STATE="will be created, mode 0700"
if [ -d "$DIR" ]; then
    PROFILE_STATE="exists"
    if [ -L "$DIR/SingletonLock" ]; then
        target=$(readlink "$DIR/SingletonLock" 2>/dev/null)
        lockpid=${target##*-}
        case $lockpid in
            ''|*[!0-9]*) lockpid="" ;;
        esac
        if [ -n "$lockpid" ]; then
            if ps -p "$lockpid" >/dev/null 2>&1; then
                running=$(ps -p "$lockpid" -o comm= 2>/dev/null)
                PROFILE_STATE="exists, OPEN in a running process (pid $lockpid)"
                if [ -z "$REFUSAL" ]; then
                    REFUSAL="the profile folder $DIR is already open in a running process: pid $lockpid (${running:-unknown}). A second Chrome on the same folder only hands its window to the first one, and the debugging port would not open. Nothing was started. Use another --user-data-dir, or close that Chrome yourself."
                fi
            else
                PROFILE_STATE="exists (a stale lock from pid $lockpid, which is gone; Chrome clears it)"
            fi
        fi
    fi
fi

# ---------------------------------------------------------------------------------------------------------------------------------------------------------------
# the plan

COMMAND="\"$CHROME\" --remote-debugging-port=$PORT --remote-allow-origins='*' --user-data-dir=\"$DIR\" --no-first-run --no-default-browser-check"

print_plan() {
    echo "$PROG: $1"
    echo "  chrome   : $CHROME"
    echo "  port     : $PORT ($PORT_STATE)"
    echo "  profile  : $DIR ($PROFILE_STATE)"
    echo "  wait     : $WAIT s for the port to have a listener once Chrome is started"
    echo "  command  : $COMMAND"
    echo "  how      : started in the background, detached from this terminal; nothing else is stopped, closed, copied or read"
    if [ "$PORT" != "$DEFAULT_PORT" ]; then
        echo "  then     : export DY_CDP_ENDPOINT=http://127.0.0.1:$PORT   (dy looks at port $DEFAULT_PORT unless told otherwise)"
    fi
    echo "  then     : node \"$ROOT/bin/dy.mjs\" doctor"
}

if [ "$PRINT" = 1 ]; then
    print_plan "dry run, nothing is started or created"
    if [ -n "$REFUSAL" ]; then
        echo "$PROG: REFUSED: $REFUSAL" >&2
        exit 1
    fi
    exit 0
fi

if [ -n "$REFUSAL" ]; then
    echo "$PROG: REFUSED: $REFUSAL" >&2
    exit 1
fi

# ---------------------------------------------------------------------------------------------------------------------------------------------------------------
# start it

if [ ! -d "$DIR" ]; then
    mkdir -p "$DIR" || { echo "$PROG: cannot create $DIR" >&2; exit 2; }
    chmod 700 "$DIR"
fi

nohup "$CHROME" --remote-debugging-port="$PORT" --remote-allow-origins='*' --user-data-dir="$DIR" --no-first-run --no-default-browser-check >/dev/null 2>&1 &
CHROME_PID=$!
disown "$CHROME_PID" 2>/dev/null

# Wait for the port to have a listener; look with port_holders, never connect. The clock is bash's SECONDS, which ticks in whole seconds: the wait is more than $WAIT s
# and at most $WAIT s plus one second and the length of the last look (a count of half-second sleeps would add the time of every look, ps and lsof, to the wait).
up=0
deadline=$((SECONDS + WAIT + 1))
while [ "$SECONDS" -lt "$deadline" ]; do
    if ! ps -p "$CHROME_PID" >/dev/null 2>&1; then
        break
    fi
    holders=$(port_holders "$PORT")
    looked=$?
    if [ "$looked" = 0 ]; then
        if [ -n "$holders" ]; then up=1; break; fi
    else
        port_taken_by_bind_test "$PORT"
        bound=$?
        if [ "$bound" = 0 ]; then up=1; break; fi
        if [ "$bound" = 2 ]; then break; fi
    fi
    sleep 0.5
done

if [ "$up" = 1 ]; then
    echo "$PROG: started Chrome (pid $CHROME_PID), debugging port $PORT, profile $DIR"
    echo "  next 1: in that Chrome, log in to the consoles you will use (千川, 罗盘, 抖店, 百应). Do not open 抖店's 订单报备 page: it logs the session out."
    if [ "$PORT" != "$DEFAULT_PORT" ]; then
        echo "  next 2: export DY_CDP_ENDPOINT=http://127.0.0.1:$PORT"
        echo "  next 3: node \"$ROOT/bin/dy.mjs\" doctor"
    else
        echo "  next 2: node \"$ROOT/bin/dy.mjs\" doctor"
    fi
    exit 0
fi

if ps -p "$CHROME_PID" >/dev/null 2>&1; then
    echo "$PROG: Chrome (pid $CHROME_PID) is running, but nothing answered on port $PORT within $WAIT s. It was left running. Look at it, and check with  node \"$ROOT/bin/dy.mjs\" doctor.  To see Chrome's own messages, run this command by hand in a terminal: $COMMAND" >&2
else
    echo "$PROG: Chrome (pid $CHROME_PID) ended right after it was started. Run this command by hand in a terminal to see why: $COMMAND" >&2
fi
exit 3
