// dotnet run -c Release -- schema.graphql case1.graphql [--no-introspection] [--search-off]
using HotChocolate.Execution;
using Microsoft.Extensions.DependencyInjection;

var builder = new ServiceCollection()
    .AddGraphQL()
    .AddDocumentFromString(File.ReadAllText(args[0]))
    // schema-first fields need some resolver before Hot Chocolate will build; only introspection runs here
    .UseField(next => next)
    .ModifyOptions(o => o.EnableSemanticIntrospection = !args.Contains("--search-off"));

if (args.Contains("--no-introspection"))
{
    builder.DisableIntrospection();
}

var executor = await builder.BuildRequestExecutorAsync();
var result = await executor.ExecuteAsync(File.ReadAllText(args[1]));
Console.WriteLine(result.ToJson());
