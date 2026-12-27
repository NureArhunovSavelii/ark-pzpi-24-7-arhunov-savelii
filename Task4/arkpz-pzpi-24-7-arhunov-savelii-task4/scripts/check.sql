SELECT d.name, e."externalId", e.type, e."temperatureC", r.id AS request, r.status, v.status AS visit,
       (SELECT count(*) FROM visit_tasks t WHERE t."visitId"=v.id) AS tasks
FROM devices d JOIN iot_events e ON e."deviceId"=d.id
LEFT JOIN help_requests r ON r."eventId"=e.id
LEFT JOIN visits v ON v."requestId"=r.id
ORDER BY e."receivedAt" DESC LIMIT 12;
