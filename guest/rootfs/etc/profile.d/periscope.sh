# Browser console niceties (sourced by login shells).

# Window title "user@host: dir" via OSC 0. The page shows it on the Terminal window, and the
# first one tells the page that the shell is ready.
case "${TERM:-}" in
  xterm*) PROMPT_COMMAND='printf "\033]0;%s@%s: %s\007" "${USER:-root}" "${HOSTNAME%%.*}" "${PWD/#$HOME/\~}"' ;;
esac

# Login banner, once per login shell.
if [ -t 1 ] && [ -z "${PERISCOPE_BANNER_SHOWN:-}" ] && [ -r /etc/periscope/banner ]; then
  export PERISCOPE_BANNER_SHOWN=1
  cat /etc/periscope/banner
fi
