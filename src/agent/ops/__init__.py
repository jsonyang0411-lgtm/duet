"""The private approval console (P14): a small web page the WeChat door serves next to the operator's own chat.

* ``store.py``: what it reads of ``agent.db`` (the cards still waiting, what was settled lately) and its own two tables there:
  ``feedback_events`` (every approval, rejection with its reason and modification, from the console AND from WeChat: the
  structured record P15 learns from and P16 counts) and ``card_files`` (the pictures that went with a card).
* ``auth.py``: the token, the login sessions (an HMAC cookie, HttpOnly, SameSite=Strict), CSRF, one-time login links, the
  failed-login limit and who may connect at all (this machine, the home network, Tailscale).
* ``app.py`` + ``pages.py`` + ``static/``: the WSGI app and its pages, under a strict CSP (no inline script or style).
* ``server.py``: the threaded stdlib server the door starts on a thread of its own.
* ``door.py``: the door's side (a mixin of ``watch.Watcher``): every button becomes a job that runs on the operator's own
  thread, and every approval or cancel goes through ``Proposals.operator_line`` as a whole-line 「执行 N 的 …」 / 「取消 N
  的 …」, exactly as if he had typed it: the console never marks an item, never calls an executor, never sends a message.

Standard library only.
"""
