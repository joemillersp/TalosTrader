using Microsoft.AspNetCore.Mvc;
using System.Net.Http;
using System.Threading.Tasks;
using Microsoft.Extensions.Logging;
using System.Collections.Generic;
using System.Linq;
using System;
using TalosTrader.Server.Models;
using System.Text.Json;

namespace TalosTrader.Server.Controllers
{
    [ApiController]
    [Route("[controller]")]
    public class WeatherForecastController : ControllerBase
    {
        private readonly ILogger<WeatherForecastController> _logger;
        private readonly HttpClient _httpClient;

        public WeatherForecastController(ILogger<WeatherForecastController> logger, IHttpClientFactory httpClientFactory)
        {
            _logger = logger;
            _httpClient = httpClientFactory.CreateClient("TWSClient");

            _httpClient.DefaultRequestHeaders.AcceptLanguage.Add(new System.Net.Http.Headers.StringWithQualityHeaderValue("en-US", 0.9));
            _httpClient.DefaultRequestHeaders.AcceptLanguage.Add(new System.Net.Http.Headers.StringWithQualityHeaderValue("en", 0.9));

            _httpClient.DefaultRequestHeaders.Add("Cache-Control", "max-age=0");
            _httpClient.DefaultRequestHeaders.Add("Connection", "keep-alive");

            _httpClient.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36");

            _httpClient.DefaultRequestHeaders.Add("sec-ch-ua", "\"Not)A;Brand\";v=\"99\", \"Google Chrome\";v=\"127\", \"Chromium\";v=\"127\"");
            _httpClient.DefaultRequestHeaders.Add("sec-ch-ua-mobile", "?0");
            _httpClient.DefaultRequestHeaders.Add("sec-ch-ua-platform", "\"Windows\"");
            _httpClient.DefaultRequestHeaders.Add("Sec-Fetch-Dest", "document");
            _httpClient.DefaultRequestHeaders.Add("Sec-Fetch-Mode", "navigate");
            _httpClient.DefaultRequestHeaders.Add("Sec-Fetch-Site", "none");
            _httpClient.DefaultRequestHeaders.Add("Sec-Fetch-User", "?1");
            _httpClient.DefaultRequestHeaders.Add("Upgrade-Insecure-Requests", "1");
        }

        [HttpGet(Name = "GetAccount")]
        public async Task<IActionResult> GetAccount()
        {
            try
            {
                var response = await _httpClient.GetAsync("https://localhost:5000/v1/api/portfolio/accounts");

                // Check if the response was successful
                if (!response.IsSuccessStatusCode)
                {
                    return StatusCode((int)response.StatusCode, "Failed to retrieve account information.");
                }

                var content = await response.Content.ReadAsStringAsync();

                // Deserialize JSON content to List<Account> object
                var accounts = JsonSerializer.Deserialize<List<Account>>(content, new JsonSerializerOptions
                {
                    PropertyNameCaseInsensitive = true
                });

                if (accounts == null || accounts.Count == 0)
                {
                    return NotFound("No account information could be retrieved.");
                }

                return Ok(accounts);
            }
            catch (HttpRequestException httpRequestException)
            {
                // Handle request-specific exceptions
                return StatusCode(500, $"Request error: {httpRequestException.Message}");
            }
            catch (JsonException jsonException)
            {
                // Handle deserialization-specific exceptions
                return StatusCode(500, $"JSON Parsing error: {jsonException.Message}");
            }
            catch (System.Exception ex)
            {
                // General exception handling
                return StatusCode(500, $"An unexpected error occurred: {ex.Message}");
            }
        }
    }
}
