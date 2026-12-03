# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 neutro74
# Veil's fish, for every user: the kw layer's environment (its
# /etc/profile.d/kw-*.sh, written for sh), a quiet prompt, commands that
# install themselves when typed, short words for everyday things (install,
# remove, update, search, tips), and fastfetch in the first terminal.
# Anything in ~/.config/fish/config.fish runs after this and wins.

if not set -q __veil_env
    set -gx __veil_env 1
    set -q LANG; or set -gx LANG C.UTF-8
    # The kw profile files read /proc/cmdline and /run/user for GL and
    # Wayland: run them in sh and take what they export.
    for kv in (sh -c 'for f in /etc/profile.d/kw-*.sh; do [ -r "$f" ] && . "$f"; done; env -0' 2>/dev/null | string split0)
        set -l k (string split -m1 = -- $kv)
        switch $k[1]
            case PWD OLDPWD SHLVL _ _kw_sh __veil_env
                continue
            case PATH
                set -gx PATH (string split : -- $k[2])
            case '*'
                set -gx $k[1] $k[2]
        end
    end
end

status is-interactive; or return

# Completions from the man pages come from a service (/etc/init.d/veil-completions),
# once per machine: not fish's own job at each user's first start, which would
# take minutes of the emulated CPU just as the first terminal opens.
contains /var/cache/fish/generated_completions $fish_complete_path
or set -a fish_complete_path /var/cache/fish/generated_completions
set -q __fish_cache_dir; and not test -d $__fish_cache_dir/generated_completions
and mkdir -p $__fish_cache_dir/generated_completions 2>/dev/null

set -g fish_greeting
set -g fish_color_command white --bold
set -g fish_color_param normal
set -g fish_color_quote brwhite
set -g fish_color_autosuggestion brblack
set -g fish_color_comment brblack
set -g fish_color_error red
set -g fish_color_operator brwhite
set -g fish_color_redirection brwhite
set -g fish_color_end brblack
set -g fish_color_valid_path --underline
set -g fish_pager_color_prefix white --bold
set -g fish_pager_color_description brblack
set -g fish_pager_color_progress brblack

# The git branch, read from .git/HEAD: no git process per prompt.
function __veil_branch
    set -l d $PWD
    while test -n "$d"
        if test -f $d/.git/HEAD
            read -l head <$d/.git/HEAD
            string replace -r '^ref: refs/heads/' '' -- $head | string sub -l 24
            return
        end
        test "$d" = /; and return
        set d (path dirname $d)
    end
end

function fish_prompt
    set -l last $status
    set -l arrow (set_color white --bold)'›'
    test $last -ne 0; and set arrow (set_color red --bold)'›'
    set -l where (set_color brblack)(prompt_pwd -D 2)
    set -l branch (__veil_branch)
    test -n "$branch"; and set where "$where "(set_color white)"$branch"
    fish_is_root_user; and set where (set_color red)'root '"$where"
    echo -n -s $where ' ' $arrow (set_color normal) ' '
end

function fish_right_prompt
    test $CMD_DURATION -gt 3000; or return
    set_color brblack
    echo -n (math -s1 $CMD_DURATION / 1000)s
    set_color normal
end

# A command that is not installed: install the package that has it, then run it.
function fish_command_not_found
    if test "$KW_AUTO_APT" = 0
        or not awk -v c=$argv[1] '$1 == c { f = 1; exit } END { exit !f }' /usr/lib/kw-commands 2>/dev/null
        or not /usr/local/sbin/kw-apt-install $argv[1]
        printf '%s%s: not found.%s Try %ssearch %s%s to look for it.\n' (set_color red) $argv[1] (set_color normal) (set_color --bold) $argv[1] (set_color normal) >&2
        return 127
    end
    $argv
end

# Debian's names for bat and fd, under the names everyone else uses.
if command -q batcat; and not command -q bat
    function bat --wraps batcat
        batcat $argv
    end
end
if command -q fdfind; and not command -q fd
    function fd --wraps fdfind
        fdfind $argv
    end
end

function __veil_sudo
    if fish_is_root_user
        $argv
    else
        sudo $argv
    end
end

if not fish_is_root_user
    function apt --wraps apt
        sudo apt $argv
    end
    function apt-get --wraps apt-get
        sudo apt-get $argv
    end
end

function install --description 'Install apps: install firefox-esr gimp'
    if test (count $argv) -eq 0
        echo 'Usage: install NAME...   (search WORDS finds names)'
        return 1
    end
    __veil_sudo apt install -y $argv
end

function remove --description 'Remove apps: remove gimp'
    if test (count $argv) -eq 0
        echo 'Usage: remove NAME...'
        return 1
    end
    __veil_sudo apt remove -y $argv; and __veil_sudo apt autoremove -y -qq
end

function update --description 'Update everything'
    __veil_sudo apt update; and __veil_sudo apt upgrade -y
end

function search --description 'Find apps to install: search photo editor'
    if test (count $argv) -eq 0
        echo 'Usage: search WORDS'
        return 1
    end
    command apt search --names-only $argv 2>/dev/null | string match -rv '^(Sorting|Full Text|WARNING)'
end

function tips --description 'The basics'
    set -l b (set_color --bold)
    set -l d (set_color brblack)
    set -l n (set_color normal)
    echo
    echo "  $b""Apps$n"
    echo "    install NAME     $d""install an app (install python3)$n"
    echo "    remove NAME      $d""remove one$n"
    echo "    search WORDS     $d""find one by what it does$n"
    echo "    update           $d""update everything$n"
    echo "    $d""Type any command that isn't installed and it installs itself.$n"
    echo
    echo "  $b""Files$n"
    echo "    ls               $d""what's here$n"
    echo "    cd FOLDER        $d""go into a folder (cd .. goes back up)$n"
    echo "    nano FILE        $d""edit a file (Ctrl+O saves, Ctrl+X quits)$n"
    echo
    echo "  $b""Typing$n"
    echo "    Tab              $d""finish a name, or show the choices$n"
    echo "    →                $d""take the gray suggestion$n"
    echo "    ↑                $d""the last command again$n"
    echo "    Ctrl+C           $d""stop what's running$n"
    echo
end

if status is-login; and not set -q __veil_greeted; and command -q fastfetch
    set -gx __veil_greeted 1
    fastfetch
    echo (set_color brblack)'  Type '(set_color white --bold)'tips'(set_color normal)(set_color brblack)' for the basics.'(set_color normal)
    echo
end
