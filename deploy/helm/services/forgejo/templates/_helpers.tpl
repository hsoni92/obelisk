{{- define "forgejo.configEnv" -}}
- name: FORGEJO__database__DB_TYPE
  value: sqlite3
- name: FORGEJO__database__PATH
  value: /data/gitea/gitea.db
- name: FORGEJO__repository__ROOT
  value: /data/git/repositories
- name: FORGEJO__security__INSTALL_LOCK
  value: "true"
- name: FORGEJO__service__DISABLE_REGISTRATION
  value: "true"
- name: FORGEJO__server__HTTP_PORT
  value: "3000"
- name: FORGEJO__server__DISABLE_SSH
  value: "true"
- name: FORGEJO__server__START_SSH_SERVER
  value: "false"
- name: DISABLE_SSH
  value: "true"
{{- if .Values.serverDomain }}
- name: FORGEJO__server__DOMAIN
  value: {{ .Values.serverDomain | quote }}
{{- end }}
{{- if .Values.rootURL }}
- name: FORGEJO__server__ROOT_URL
  value: {{ .Values.rootURL | quote }}
{{- end }}
- name: FORGEJO__security__SECRET_KEY
  valueFrom:
    secretKeyRef:
      name: {{ .Release.Name }}
      key: secretKey
- name: FORGEJO__security__INTERNAL_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ .Release.Name }}
      key: internalToken
{{- end -}}