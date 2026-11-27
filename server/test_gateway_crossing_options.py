"""The merged crossing comparison endpoint keeps the gateway's existing auth."""
import io
import unittest
from unittest.mock import Mock, patch
from rubik_pi.server.access_gateway import GatewayHandler

class GatewayCrossingTests(unittest.TestCase):
    def handler(self, authorized=True, length='12'):
        h=object.__new__(GatewayHandler)
        h.path='/crossing-options'
        h.headers={'Authorization':'Bearer test-token','Content-Length':length}
        h.server=Mock(upstream_port=8000)
        h.server.credentials.permits_read.return_value=authorized
        h.rfile=io.BytesIO(b'{"links":[]}')
        h.json_reply=Mock();h.reply=Mock()
        return h

    def test_denied_requests_do_not_reach_upstream(self):
        with patch('rubik_pi.server.access_gateway.HTTPConnection') as connection:
            for authorized,length,status in [(False,'12',401),(True,'1000001',413),(True,'bad',413)]:
                h=self.handler(authorized,length);h.do_POST()
                self.assertEqual(h.json_reply.call_args.args[0],status)
            connection.assert_not_called()

    def test_authorized_request_preserves_payload_and_response(self):
        h=self.handler(length='12')
        with patch('rubik_pi.server.access_gateway.HTTPConnection') as connection:
            connection.return_value.getresponse.return_value.status=200
            connection.return_value.getresponse.return_value.read.return_value=b'{"choices":[]}'
            h.do_POST()
            connection.return_value.request.assert_called_once_with('POST','/crossing-options',body=b'{"links":[]}',headers={'Content-Type':'application/json'})
        h.reply.assert_called_once_with(200,b'{"choices":[]}')
