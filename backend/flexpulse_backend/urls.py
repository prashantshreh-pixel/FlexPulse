"""
URL configuration for flexpulse_backend project.
"""
import os
from pathlib import Path
from django.contrib import admin
from django.http import Http404
from django.views.generic import TemplateView
from django.urls import path, re_path, include
from django.views.static import serve
from django.conf import settings

admin_slug = os.environ.get('DJANGO_ADMIN_URL', 'admin/').strip('/')
admin_path = f'{admin_slug}/' if admin_slug else 'admin/'

PROJECT_ROOT = Path(settings.BASE_DIR).parent
DIST_DIR = PROJECT_ROOT / 'dist'
PUBLIC_DIR = PROJECT_ROOT / 'public'


def serve_with_public_fallback(request, path: str, subdir: str = ''):
    """Serve static files from dist/ first, falling back to public/ if dist/ is absent."""
    candidates = [
        DIST_DIR / subdir if subdir else DIST_DIR,
        PUBLIC_DIR / subdir if subdir else PUBLIC_DIR,
    ]
    for root in candidates:
        if root.is_dir():
            try:
                return serve(request, path, document_root=str(root))
            except Http404:
                continue
    raise Http404(f'Static resource not found: {path}')


urlpatterns = [
    path(admin_path, admin.site.urls),
    path('api/', include('api.urls')),
    path('favicon.svg', serve_with_public_fallback, {'path': 'favicon.svg'}),
    path('assets/<path:path>', serve, {
        'document_root': str(DIST_DIR / 'assets'),
    }),
    path('images/<path:path>', serve_with_public_fallback, {'subdir': 'images'}),
    re_path(r'^.*$', TemplateView.as_view(template_name='index.html')),
]
