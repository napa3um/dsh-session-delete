/**
 * Browser half of the session-delete bundle: a destructive Delete action in
 * the Session menu, its confirmation dialog in the frame-wide overlay, and the
 * request that posts the Session id to the Host's deletion route.
 *
 * React comes from the shell's shared module table; no Harness Client package
 * is imported. The dialog copies the host Modal's geometry from its shipped
 * stylesheet and uses only theme tokens.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-delete',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    /** Locale namespace owned by this bundle. */
    const NS = 'session-delete'
    /** Keyed context-menu icon slot entry. */
    const ICON_KEY = 'session-delete.trash'
    /** Browser-relative form of the Host route, resolved against the document base. */
    const DELETE_ROUTE = 'api/session-delete/delete'
    /** Bound on the deletion request, so a stalled Host cannot trap the dialog. */
    const DELETE_TIMEOUT_MS = 30000
    /** Browser-local marker for Sessions whose durable record was deleted. */
    const TOMBSTONE_KEY = 'dsh.session-delete.deleted.v1'
    /** Bound on remembered deletions; older ids fall off the marker. */
    const TOMBSTONE_LIMIT = 200

    /** Operation labels shown in the Session menu and its confirmation dialog. */
    const dictionaries = {
      zh: {
        'menu.delete': '删除会话',
        'dialog.title': '删除此会话？',
        'dialog.body': '“{title}”及其保存的对话历史、它的子代理会话，以及只有它们使用的附件都将被永久删除。此操作无法撤销。',
        'dialog.bodyUntitled': '此会话及其保存的对话历史、它的子代理会话，以及只有它们使用的附件都将被永久删除。此操作无法撤销。',
        'dialog.cancel': '取消',
        'dialog.confirm': '删除',
        'dialog.busy': '正在删除会话…',
        'dialog.failed': '无法删除该会话。',
        'dialog.active': '该会话仍有正在执行的工作，例如一轮对话、子代理或任务。请先停止后再试。',
        'dialog.missing': '该会话已不存在。',
        'dialog.unsupported': '该会话的存储格式无法被此插件删除。',
        'dialog.unsafe': '该会话的存储文件不在预期位置，因此未删除任何内容。',
        'dialog.network': '应用无法连接到 Harness。请重试。',
        'toast.deleted': '会话已删除',
        'toast.attachmentsRemoved': '附件已删除：{n}。',
        'toast.subagentsRemoved': '子代理会话已删除：{n}。',
        'toast.schedulesRemoved': '提醒已删除：{n}。',
      },
      en: {
        'menu.delete': 'Delete session',
        'dialog.title': 'Delete this session?',
        'dialog.body': '“{title}” is permanently deleted, including its stored conversation history, its subagent sessions, and the attachments only they used. This cannot be undone.',
        'dialog.bodyUntitled': 'This session is permanently deleted, including its stored conversation history, its subagent sessions, and the attachments only they used. This cannot be undone.',
        'dialog.cancel': 'Cancel',
        'dialog.confirm': 'Delete',
        'dialog.busy': 'Deleting session…',
        'dialog.failed': 'The session could not be deleted.',
        'dialog.active': 'This session still has running work, such as a turn, a subagent, or a job. Stop it, then try again.',
        'dialog.missing': 'This session no longer exists.',
        'dialog.unsupported': 'This session is stored in a format this plugin cannot delete.',
        'dialog.unsafe': 'The stored files for this session are not where they were expected, so nothing was deleted.',
        'dialog.network': 'The app could not reach Harness. Try again.',
        'toast.deleted': 'Session deleted',
        'toast.attachmentsRemoved': 'Attachments removed: {n}.',
        'toast.subagentsRemoved': 'Subagent sessions removed: {n}.',
        'toast.schedulesRemoved': 'Reminders removed: {n}.',
      },
      ja: {
        'menu.delete': 'セッションを削除',
        'dialog.title': 'このセッションを削除しますか？',
        'dialog.body': '「{title}」は保存された会話履歴、そのサブエージェントセッション、およびそれらだけが使った添付ファイルとともに完全に削除されます。この操作は元に戻せません。',
        'dialog.bodyUntitled': 'このセッションは保存された会話履歴、そのサブエージェントセッション、およびそれらだけが使った添付ファイルとともに完全に削除されます。この操作は元に戻せません。',
        'dialog.cancel': 'キャンセル',
        'dialog.confirm': '削除',
        'dialog.busy': 'セッションを削除中…',
        'dialog.failed': 'セッションを削除できませんでした。',
        'dialog.active': 'このセッションにはまだ実行中の作業（ターン、サブエージェント、ジョブなど）があります。停止してから再試行してください。',
        'dialog.missing': 'このセッションはすでに存在しません。',
        'dialog.unsupported': 'このセッションは、このプラグインで削除できない形式で保存されています。',
        'dialog.unsafe': 'このセッションの保存ファイルが想定の場所になく、何も削除されていません。',
        'dialog.network': 'アプリは Harness に接続できませんでした。再試行してください。',
        'toast.deleted': 'セッションを削除しました',
        'toast.attachmentsRemoved': '添付ファイルを削除しました：{n} 件。',
        'toast.subagentsRemoved': 'サブエージェントセッションを削除しました：{n} 件。',
        'toast.schedulesRemoved': 'リマインダーを削除しました：{n} 件。',
      },
      es: {
        'menu.delete': 'Eliminar sesión',
        'dialog.title': '¿Eliminar esta sesión?',
        'dialog.body': '«{title}» se elimina de forma permanente, incluido su historial de conversación guardado, sus sesiones de subagente y los adjuntos que solo ellas usaban. Esta acción no se puede deshacer.',
        'dialog.bodyUntitled': 'Esta sesión se elimina de forma permanente, incluido su historial de conversación guardado, sus sesiones de subagente y los adjuntos que solo ellas usaban. Esta acción no se puede deshacer.',
        'dialog.cancel': 'Cancelar',
        'dialog.confirm': 'Eliminar',
        'dialog.busy': 'Eliminando la sesión…',
        'dialog.failed': 'No se pudo eliminar la sesión.',
        'dialog.active': 'Esta sesión aún tiene trabajo en curso, como un turno, un subagente o una tarea. Deténgalo e inténtelo de nuevo.',
        'dialog.missing': 'Esta sesión ya no existe.',
        'dialog.unsupported': 'Esta sesión se guarda en un formato que este plugin no puede eliminar.',
        'dialog.unsafe': 'Los archivos guardados de esta sesión no están donde se esperaba, así que no se eliminó nada.',
        'dialog.network': 'La aplicación no pudo comunicarse con Harness. Inténtelo de nuevo.',
        'toast.deleted': 'Sesión eliminada',
        'toast.attachmentsRemoved': 'Adjuntos eliminados: {n}.',
        'toast.subagentsRemoved': 'Sesiones de subagente eliminadas: {n}.',
        'toast.schedulesRemoved': 'Recordatorios eliminados: {n}.',
      },
      fr: {
        'menu.delete': 'Supprimer la session',
        'dialog.title': 'Supprimer cette session ?',
        'dialog.body': '« {title} » est définitivement supprimée, y compris son historique de conversation enregistré, ses sessions de sous-agent et les pièces jointes que seules celles-ci utilisaient. Cette action est irréversible.',
        'dialog.bodyUntitled': 'Cette session est définitivement supprimée, y compris son historique de conversation enregistré, ses sessions de sous-agent et les pièces jointes que seules celles-ci utilisaient. Cette action est irréversible.',
        'dialog.cancel': 'Annuler',
        'dialog.confirm': 'Supprimer',
        'dialog.busy': 'Suppression de la session…',
        'dialog.failed': 'Impossible de supprimer la session.',
        'dialog.active': 'Cette session a encore du travail en cours, comme un tour, un sous-agent ou une tâche. Arrêtez-le, puis réessayez.',
        'dialog.missing': 'Cette session n’existe plus.',
        'dialog.unsupported': 'Cette session est stockée dans un format que ce plugin ne peut pas supprimer.',
        'dialog.unsafe': 'Les fichiers enregistrés de cette session ne sont pas à l’emplacement attendu ; rien n’a été supprimé.',
        'dialog.network': 'L’application n’a pas pu joindre Harness. Réessayez.',
        'toast.deleted': 'Session supprimée',
        'toast.attachmentsRemoved': 'Pièces jointes supprimées : {n}.',
        'toast.subagentsRemoved': 'Sessions de sous-agent supprimées : {n}.',
        'toast.schedulesRemoved': 'Rappels supprimés : {n}.',
      },
      de: {
        'menu.delete': 'Sitzung löschen',
        'dialog.title': 'Diese Sitzung löschen?',
        'dialog.body': '„{title}“ wird dauerhaft gelöscht, einschließlich des gespeicherten Gesprächsverlaufs, der Subagenten-Sitzungen und der Anhänge, die nur diese nutzten. Das lässt sich nicht rückgängig machen.',
        'dialog.bodyUntitled': 'Diese Sitzung wird dauerhaft gelöscht, einschließlich des gespeicherten Gesprächsverlaufs, der Subagenten-Sitzungen und der Anhänge, die nur diese nutzten. Das lässt sich nicht rückgängig machen.',
        'dialog.cancel': 'Abbrechen',
        'dialog.confirm': 'Löschen',
        'dialog.busy': 'Sitzung wird gelöscht…',
        'dialog.failed': 'Die Sitzung konnte nicht gelöscht werden.',
        'dialog.active': 'In dieser Sitzung läuft noch Arbeit, etwa ein Zug, ein Subagent oder eine Aufgabe. Beenden Sie sie und versuchen Sie es erneut.',
        'dialog.missing': 'Diese Sitzung existiert nicht mehr.',
        'dialog.unsupported': 'Diese Sitzung ist in einem Format gespeichert, das dieses Plugin nicht löschen kann.',
        'dialog.unsafe': 'Die gespeicherten Dateien dieser Sitzung liegen nicht am erwarteten Ort; es wurde nichts gelöscht.',
        'dialog.network': 'Die App konnte Harness nicht erreichen. Versuchen Sie es erneut.',
        'toast.deleted': 'Sitzung gelöscht',
        'toast.attachmentsRemoved': 'Anhänge gelöscht: {n}.',
        'toast.subagentsRemoved': 'Subagenten-Sitzungen gelöscht: {n}.',
        'toast.schedulesRemoved': 'Erinnerungen gelöscht: {n}.',
      },
      ru: {
        'menu.delete': 'Удалить сеанс',
        'dialog.title': 'Удалить этот сеанс?',
        'dialog.body': '«{title}» будет удалён вместе с сохранённой историей переписки, дочерними субагентскими сеансами и вложениями, которые использовали только они. Это действие нельзя отменить.',
        'dialog.bodyUntitled': 'Этот сеанс будет удалён вместе с сохранённой историей переписки, дочерними субагентскими сеансами и вложениями, которые использовали только они. Это действие нельзя отменить.',
        'dialog.cancel': 'Отмена',
        'dialog.confirm': 'Удалить',
        'dialog.busy': 'Удаление сеанса…',
        'dialog.failed': 'Не удалось удалить сеанс.',
        'dialog.active': 'В сеансе ещё выполняется работа: ход, субагент или задание. Остановите её и повторите попытку.',
        'dialog.missing': 'Этого сеанса больше нет.',
        'dialog.unsupported': 'Сеанс хранится в формате, который этот плагин не может удалить.',
        'dialog.unsafe': 'Файлы этого сеанса находятся не там, где ожидалось, поэтому ничего не удалено.',
        'dialog.network': 'Приложение не смогло связаться с Harness. Повторите попытку.',
        'toast.deleted': 'Сеанс удалён',
        'toast.attachmentsRemoved': 'Вложений удалено: {n}.',
        'toast.subagentsRemoved': 'Дочерних сеансов удалено: {n}.',
        'toast.schedulesRemoved': 'Напоминаний удалено: {n}.',
      },
      pt: {
        'menu.delete': 'Excluir sessão',
        'dialog.title': 'Excluir esta sessão?',
        'dialog.body': '“{title}” é excluída permanentemente, incluindo o histórico de conversa salvo, as sessões de subagente e os anexos que somente elas usavam. Não é possível desfazer.',
        'dialog.bodyUntitled': 'Esta sessão é excluída permanentemente, incluindo o histórico de conversa salvo, as sessões de subagente e os anexos que somente elas usavam. Não é possível desfazer.',
        'dialog.cancel': 'Cancelar',
        'dialog.confirm': 'Excluir',
        'dialog.busy': 'Excluindo a sessão…',
        'dialog.failed': 'Não foi possível excluir a sessão.',
        'dialog.active': 'Esta sessão ainda tem trabalho em andamento, como um turno, um subagente ou uma tarefa. Pare-o e tente novamente.',
        'dialog.missing': 'Esta sessão não existe mais.',
        'dialog.unsupported': 'Esta sessão está armazenada em um formato que este plugin não consegue excluir.',
        'dialog.unsafe': 'Os arquivos salvos desta sessão não estão no local esperado, então nada foi excluído.',
        'dialog.network': 'O aplicativo não conseguiu alcançar o Harness. Tente novamente.',
        'toast.deleted': 'Sessão excluída',
        'toast.attachmentsRemoved': 'Anexos excluídos: {n}.',
        'toast.subagentsRemoved': 'Sessões de subagente excluídas: {n}.',
        'toast.schedulesRemoved': 'Lembretes excluídos: {n}.',
      },
    }

    /**
     * Host Modal geometry, copied from the shipped primitive stylesheet so the
     * dialog reads as the same surface kind as the app's own modals.
     */
    const styles = `
.dsh-session-delete-layer{pointer-events:auto;position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:max(24px,var(--dsh-frame-overlay-top,24px)) 24px}
.dsh-session-delete-mask{position:absolute;inset:var(--dsh-frame-chrome-top,0px) 0 0;background:var(--dsw-alias-bg-mask-1);backdrop-filter:var(--dsw-mask-blur)}
.dsh-session-delete-dialog{box-sizing:border-box;position:relative;z-index:1;display:flex;flex-direction:column;gap:20px;width:min(380px,100%);max-height:100%;padding:0 0 24px;overflow:hidden;border:0;border-radius:var(--dsw-radius-panel);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary)}
.dsh-session-delete-dialog:focus{outline:none}
.dsh-session-delete-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:22px 14px 12px 24px}
.dsh-session-delete-title{margin:0;font-size:16px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary)}
.dsh-session-delete-description{margin:0;padding:0 24px;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.dsh-session-delete-path{margin:0;padding:0 24px;font-family:var(--ds-font-family-code);font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-session-delete-status{margin:0;padding:0 24px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dsh-session-delete-error{margin:0;padding:0 24px;font-size:13px;line-height:20px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}
.dsh-session-delete-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:0 24px}
.dsh-session-delete-button{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:72px;height:36px;padding:0 14px;border:0;border-radius:var(--dsw-radius-md);background:transparent;box-shadow:inset 0 0 0 var(--dsh-hairline-width,.5px) var(--dsh-button-outline-color,var(--dsw-alias-border-l3));color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;cursor:pointer}
.dsh-session-delete-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dsh-session-delete-button:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dsh-session-delete-button:disabled{cursor:not-allowed;opacity:.4}
.dsh-session-delete-danger:not(:disabled){color:var(--dsw-alias-state-error-primary)}
.dsh-session-delete-danger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger)}
`

    /**
     * Menu glyph: an outline trash can drawn with the current text color. The
     * menu sizes the box and its `svg` at 14px, and renders a danger row red.
     * @returns the icon element.
     */
    function TrashIcon() {
      return h('svg', {
        viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': 'true', focusable: 'false',
        style: { display: 'block' },
      },
      h('path', { d: 'M2.6 4.4h10.8', stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round' }),
      h('path', {
        d: 'M6.4 4.4V3.1a.9.9 0 0 1 .9-.9h1.4a.9.9 0 0 1 .9.9v1.3',
        stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none',
      }),
      h('path', {
        d: 'M3.9 4.9h8.2l-.6 8.1a1 1 0 0 1-1 .93H5.5a1 1 0 0 1-1-.93L3.9 4.9Z',
        stroke: 'currentColor', strokeWidth: '1.3', strokeLinejoin: 'round', fill: 'none',
      }),
      h('path', { d: 'M6.8 7.2v4.1M9.2 7.2v4.1', stroke: 'currentColor', strokeWidth: '1.2', strokeLinecap: 'round' }))
    }

    /**
     * Minimal observable store for the pending confirmation.
     * @param initial - first state.
     * @returns the snapshot source plus its single setter.
     */
    function createStore(initial) {
      let value = initial
      const listeners = new Set()
      return {
        getSnapshot: () => value,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        set: (next) => {
          if (next === value) return
          value = next
          for (const listener of [...listeners]) listener()
        },
      }
    }

    /**
     * Root overlay entry: nothing while no confirmation is pending, otherwise
     * one dialog keyed by the Session it will delete.
     * @param props - the pending request hook, deletion, dismissal, notice, and copy.
     * @returns the dialog, or null.
     */
    function SessionDeleteDialog(props) {
      const request = props.useSessionDelete(state => state.request)
      if (request === null) return null
      return h(DeleteConfirmForm, {
        key: request.sessionId,
        request,
        deleteSession: props.deleteSession,
        dismiss: props.dismiss,
        notify: props.notify,
        t: props.t,
      })
    }

    /**
     * One request's dialog: its in-flight and failure state die with it.
     * @param props - the pending request, the Host call, dismissal, and copy.
     * @returns the confirmation dialog.
     */
    function DeleteConfirmForm({ request, deleteSession, dismiss, notify, t }) {
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const dialog = useRef(null)
      // The surface, not the destructive action, takes focus: a held Enter on
      // the menu item must not confirm the deletion before the text is read.
      useEffect(() => { dialog.current?.focus() }, [])
      // A disabled action cannot hold focus, so the dialog keeps it while the
      // request runs.
      useEffect(() => { if (busy) dialog.current?.focus() }, [busy])
      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault()
            event.stopPropagation()
            dismiss()
            return
          }
          if (event.key !== 'Tab' || dialog.current === null) return
          const root = dialog.current
          // Keep keyboard focus inside the dialog. While the request runs both
          // buttons are disabled, so the dialog itself holds focus.
          const focusable = [...root.querySelectorAll('button:not(:disabled)')]
          if (focusable.length === 0) {
            event.preventDefault()
            root.focus()
            return
          }
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          const active = document.activeElement
          // The dialog surface itself holds focus on open and while the request
          // runs, so both directions wrap from it back inside the dialog.
          const onSurface = active === root
          if (event.shiftKey && (active === first || onSurface || !root.contains(active))) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && (active === last || onSurface || !root.contains(active))) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => { document.removeEventListener('keydown', onKeyDown, true) }
      }, [busy, dismiss])
      const close = () => { if (!busy) dismiss() }
      const confirm = () => {
        setBusy(true)
        setError(null)
        deleteSession(request.sessionId).then((result) => {
          if (result.ok) {
            dismiss()
            notify(completionText(result.removed, t))
            return
          }
          setBusy(false)
          setError(failureText(result.code, t))
        }, () => {
          setBusy(false)
          setError(t('dialog.failed'))
        })
      }
      return h(React.Fragment, null,
        h('style', null, styles),
        h('div', { className: 'dsh-session-delete-layer' },
          h('div', {
            className: 'dsh-session-delete-mask',
            onMouseDown: (event) => { if (event.target === event.currentTarget) close() },
          }),
          h('div', {
            ref: dialog,
            tabIndex: -1,
            className: 'dsh-session-delete-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'dsh-session-delete-title',
            'aria-describedby': 'dsh-session-delete-body',
            ...busy ? { 'aria-busy': 'true' } : {},
          },
          h('div', { className: 'dsh-session-delete-header' },
            h('h2', { className: 'dsh-session-delete-title', id: 'dsh-session-delete-title' }, t('dialog.title'))),
          h('p', { className: 'dsh-session-delete-description', id: 'dsh-session-delete-body' },
            request.displayTitle
              ? t('dialog.body', { title: request.displayTitle })
              : t('dialog.bodyUntitled')),
          request.cwd ? h('p', { className: 'dsh-session-delete-path', title: request.cwd }, request.cwd) : null,
          busy ? h('div', { className: 'dsh-session-delete-status', role: 'status' }, t('dialog.busy')) : null,
          error !== null ? h('div', { className: 'dsh-session-delete-error', role: 'alert' }, error) : null,
          h('div', { className: 'dsh-session-delete-actions' },
            h('button', {
              type: 'button', className: 'dsh-session-delete-button', disabled: busy, onClick: close,
            }, t('dialog.cancel')),
            h('button', {
              type: 'button',
              className: 'dsh-session-delete-button dsh-session-delete-danger',
              disabled: busy,
              onClick: confirm,
            }, t('dialog.confirm'))))),
      )
    }

    /**
     * Name one Host refusal in the user's language. The Host's own messages are
     * operator text and never reach the dialog.
     * @param code - failure code from the route.
     * @param t - namespace-bound translator.
     * @returns the line the dialog shows.
     */
    function failureText(code, t) {
      switch (code) {
        case 'active': return t('dialog.active')
        case 'missing': return t('dialog.missing')
        case 'unsupported': return t('dialog.unsupported')
        case 'unsafe': return t('dialog.unsafe')
        case 'network': return t('dialog.network')
        default: return t('dialog.failed')
      }
    }

    /**
     * State what the deletion removed besides the Session.
     * @param removed - Host removal summary; absent when nothing else was read.
     * @param t - namespace-bound translator.
     * @returns the completion notice.
     */
    function completionText(removed, t) {
      let text = t('toast.deleted')
      const subagents = Array.isArray(removed?.sessions) ? Math.max(0, removed.sessions.length - 1) : 0
      const attachments = Number(removed?.attachments ?? 0)
      const schedules = Number(removed?.schedules ?? 0)
      if (subagents > 0) text += ` ${t('toast.subagentsRemoved', { n: subagents })}`
      if (attachments > 0) text += ` ${t('toast.attachmentsRemoved', { n: attachments })}`
      if (schedules > 0) text += ` ${t('toast.schedulesRemoved', { n: schedules })}`
      return text
    }

    /**
     * Read the Sessions this browser deleted.
     * @returns remembered Session ids; an unreadable marker yields none.
     */
    function readTombstones() {
      try {
        const raw = window.localStorage.getItem(TOMBSTONE_KEY)
        const parsed = raw === null ? [] : JSON.parse(raw)
        return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string' && id !== '') : []
      } catch {
        return []
      }
    }

    /**
     * Persist the Sessions this browser deleted.
     * @param ids - remembered Session ids.
     */
    function writeTombstones(ids) {
      try {
        window.localStorage.setItem(TOMBSTONE_KEY, JSON.stringify(ids.slice(-TOMBSTONE_LIMIT)))
      } catch {
        // Storage unavailable: the row stays hidden for this page's lifetime.
      }
    }

    /**
     * Keep the Session list free of Sessions whose durable record was deleted.
     *
     * The running Host keeps every Session it once opened resident until the
     * process ends, and its list reports resident Sessions from memory, so a
     * deleted Session reappears on the next list read — which is what a page
     * reload does. Re-playing the Host's own removal mutation in this browser
     * keeps the row gone; the Host's durable record is already deleted.
     * @param ctx - browser plugin context owning the Session list.
     * @returns the marker that remembers one deleted Session id.
     */
    function createTombstones(ctx) {
      const ids = new Set(readTombstones())
      const applied = new Set()
      let scheduled = false
      const suppress = () => {
        const byId = ctx.sessions.list.getSnapshot().byId
        for (const id of ids) {
          if (byId[id] === undefined) {
            applied.delete(id)
            continue
          }
          if (applied.has(id)) continue
          applied.add(id)
          try {
            ctx.sessions.handleSessionRemoved?.(id)
          } catch (error) {
            ctx.logger?.warn?.('session-delete: hiding a deleted Session failed', error)
          }
        }
      }
      const schedule = () => {
        if (scheduled) return
        scheduled = true
        // A deferred pass keeps the list store out of its own notification.
        setTimeout(() => { scheduled = false; suppress() }, 0)
      }
      ctx.effect(() => ctx.sessions.list.subscribe(schedule), 'session-delete: deleted Session rows')
      schedule()
      return {
        /** @param sessionId - Session whose durable record is gone. */
        remember: (sessionId) => {
          ids.add(sessionId)
          writeTombstones([...ids])
          schedule()
        },
      }
    }

    /**
     * Post one Session id to the Host deletion route.
     * @param tombstones - browser-local marker for the Session row.
     * @param sessionId - Session to delete.
     * @returns the deletion outcome, carrying a stable failure code.
     */
    async function requestDeletion(tombstones, sessionId) {
      let response
      try {
        response = await fetch(new URL(DELETE_ROUTE, document.baseURI), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId }),
          signal: AbortSignal.timeout(DELETE_TIMEOUT_MS),
        })
      } catch {
        return { ok: false, code: 'network' }
      }
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (payload !== null && typeof payload === 'object' && payload.ok === true) {
        // The durable records are gone. A resident Session still sits in the
        // running Host's memory, so hide its row here as well — and the rows of
        // the subagent Sessions removed with it.
        const removedIds = Array.isArray(payload.removed?.sessions)
          ? payload.removed.sessions.filter(id => typeof id === 'string' && id !== '')
          : []
        for (const id of removedIds.length > 0 ? removedIds : [sessionId]) tombstones.remember(id)
        return { ok: true, removed: payload.removed }
      }
      if (payload === null || typeof payload !== 'object') {
        return { ok: false, code: response.ok ? 'failed' : 'network' }
      }
      const code = typeof payload.code === 'string' ? payload.code : 'failed'
      if (code === 'missing') {
        // Nothing durable remains; the row can only be a stale resident one.
        tombstones.remember(sessionId)
        return { ok: true }
      }
      return { ok: false, code }
    }

    return {
      inject: ['slots', 'locale', 'contextMenus', 'sessions'],
      /**
       * Register the Session menu action, its glyph, and the confirmation overlay.
       * @param ctx - browser plugin context.
       */
      apply(ctx) {
        const store = createStore({ request: null })
        const tombstones = createTombstones(ctx)
        ctx.effect(() => ctx.locale.register(NS, dictionaries), 'session-delete: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon', key: ICON_KEY,
        }, TrashIcon))
        ctx.effect(() => ctx.contextMenus.register({
          id: 'session-delete.delete',
          target: 'session',
          order: 700,
          observe: () => [ctx.sessions.list, ctx.locale],
          resolve: (target) => {
            const row = ctx.sessions.list.getSnapshot().byId[target.sessionId]
            // The conversation on screen owns this Session's live Agent, so
            // deleting it would destroy what the user is reading right now.
            if (row !== undefined && (row.retainedBy?.mainView ?? 0) > 0) return []
            return [{
              id: 'delete',
              label: t('menu.delete'),
              icon: { key: ICON_KEY },
              danger: true,
              afterContent: true,
              separatorBefore: true,
              disabled: row !== undefined && row.running,
              run: () => {
                store.set({
                  request: {
                    sessionId: target.sessionId,
                    displayTitle: target.displayTitle,
                    cwd: row?.cwd,
                  },
                })
              },
            }]
          },
        }), 'session-delete: session menu')
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'session-delete',
          locale: NS,
          inject: () => ({
            hooks: { sessionDelete: store },
            deleteSession: sessionId => requestDeletion(tombstones, sessionId),
            dismiss: () => { store.set({ request: null }) },
            notify: (text) => { ctx.contextMenus.notify(text, true) },
          }),
        }, SessionDeleteDialog))
      },
    }
  },
})
