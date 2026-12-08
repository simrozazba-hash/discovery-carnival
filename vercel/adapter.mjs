export function adaptHandler(handler) {
  return {
    fetch(request) {
      const forwardedFor = request.headers.get('x-forwarded-for') || '';
      const clientIp =
        request.headers.get('x-real-ip') || forwardedFor.split(',')[0].trim() || 'unknown';
      return handler(request, { ip: clientIp });
    },
  };
}